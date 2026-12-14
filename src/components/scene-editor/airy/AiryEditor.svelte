<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  // Airy Scene-editor core — host (P1 / A1 layout). The Scene-AUTHORING surface
  // only (the builder provides the toolbar / Explorer / status bar — no second
  // chrome). Mode selector ABOVE, then a PERSISTENT split: markup source (left)
  // beside a live Preview pane (right, ~40%). The Inspector is SELECTION-DRIVEN —
  // it rides above the Preview only while an element is selected, never a
  // permanent column. Narrow / mobile collapses the split to Write / Preview /
  // Inspect tabs. Plan: knowledge-base/01-working/2026-06-26-airy-editor-build-plan.md
  import { currentScenario, updateNodeData } from '@/stores/scenarioStore';
  import {
    inspectorPanel,
    railsAutoCollapsed,
    inspectorAutoOverride,
    focusEngaged,
    inspectorMaxWidth,
    clampPanelWidth,
    INSPECTOR_MIN,
  } from '@/stores/panelStore';
  import { settings, normalizeEditPreviewPlacement } from '@/stores/settingsStore';
  import type { SceneSelection } from '../shared';
  import type { LogicBlockEdit, LogicBlockSave } from './logicChips';
  import AiryModeBar from './AiryModeBar.svelte';
  import TestSceneButton from './TestSceneButton.svelte';
  import SceneSource from './SceneSource.svelte';
  import InspectPreview from './InspectPreview.svelte';
  import RightRailSplit from './RightRailSplit.svelte';
  import EditPreviewSwitch from './EditPreviewSwitch.svelte';
  import PreviewTabRail from './PreviewTabRail.svelte';
  import InspectorRail from './InspectorRail.svelte';
  import PreviewSection from './PreviewSection.svelte';
  import {
    previewRevealRequest,
    consumeRevealRequest,
    clearPreviewUnseen,
    requestPreviewReveal,
  } from './previewStage';
  import { findRenderedSearchRange } from '@/lib/builderSearchProjection';
  import type { SearchHit } from '@/lib/builderSearch';
  import {
    resolveWorkspaceTopology,
    railsCollapseFor,
    widthClassFor,
    isMediaMode,
  } from '@/lib/editor/workspaceTopology';
  import PanelResizeHandle from './PanelResizeHandle.svelte';
  import { inferSceneMode, type SceneModeId } from './modes';
  import { requestedLens, type LensId } from './sceneLenses';
  import { regionFocusRequest } from '@/lib/spatial/regionActions';

  // `onclose` is still part of the editor contract (the builder passes it and the
  // classic editor uses it), but the airy editor no longer renders its own exit
  // affordance — returning to the canvas is the builder's Canvas tab in NodeTabBar.
  let {
    nodeId,
    onnavigate,
    onTestScene,
    autofocusTitle = false,
    onTitleFocused,
    onHistoryUndo,
    onHistoryRedo,
    initialLens = null,
    onLensChange,
  }: {
    nodeId: string;
    onclose: () => void;
    /** A References row was clicked — switch the builder to that Scene. */
    onnavigate?: (_sceneId: string) => void;
    /**
     * Launch an ephemeral "Test this scene" run entering at this Scene, with the
     * given (raw) variable overrides. The builder host saves unsaved work, stashes
     * the overrides, and opens the player; absent, the affordance is hidden.
     */
    onTestScene?: (_nodeId: string, _overrides: Record<string, unknown>) => void;
    /**
     * This editor was just opened for a freshly-created node — autofocus (and
     * select) the title field so the author can type the name with zero clicks
     * (the "immediate typing" payoff of add-node-moves-view, dd-2026-07-11 §5b).
     */
    autofocusTitle?: boolean;
    /** Consumed the autofocus — the host clears its "just created" flag. */
    onTitleFocused?: () => void;
    /** Traverse graph history only when the canonical title input is clean. */
    onHistoryUndo?: () => void;
    onHistoryRedo?: () => void;
    /** Restored active lens for this Scene's existing PerspectivePanel state. */
    initialLens?: LensId | null;
    /** Write-through notification whenever that existing active-lens state changes. */
    onLensChange?: (_sceneId: string, _lens: LensId) => void;
  } = $props();

  let scenario = $derived($currentScenario);
  let node = $derived(scenario?.nodes.find((n) => n.id === nodeId));

  // Mode is DERIVED from the persisted Scene mode, not local state (P14): a local
  // `$state` seeded once per nodeId desynced from the store under undo/redo —
  // undoing a Mode switch reverted `sceneMode` but left the pill on the old Mode.
  // Deriving keeps the pill honest against the store at all times. Coerce a
  // stored/legacy 'basic' (retired Mode) → 'decision'; infer only when unset.
  let mode = $derived.by((): SceneModeId => {
    if (!node) return 'custom';
    const stored = node.data.sceneMode as SceneModeId | 'basic' | undefined;
    return stored === 'basic' ? 'decision' : (stored ?? inferSceneMode(node));
  });
  // Selection-driven Inspector + the mobile Write/Preview/Inspect tab.
  let selected = $state<SceneSelection>(null);
  let view = $state<'write' | 'preview' | 'inspect'>('write');
  let lastNodeId: string | undefined;
  $effect(() => {
    if (node && nodeId !== lastNodeId) {
      selected = null; // a fresh Scene starts with nothing inspected
      view = 'write';
      lastNodeId = nodeId;
    }
  });

  $effect(() => {
    const request = $regionFocusRequest;
    if (!request || request.nodeId !== nodeId) return;
    // Region actions can originate in the Preview. Surface the contributed lens
    // before its row consumes the one-shot focus request, including on mobile.
    inspectorPanel.setCollapsed(false);
    view = 'inspect';
  });

  // SceneSource owns the markup CodeMirror; the right-rail logic-block builder
  // routes its emitted snippet back through this ref to land at the caret —
  // and, for a chip-click EDIT, its save back to the token's span (R2).
  let sceneSource = $state<
    | {
        insertSnippet: (_s: string) => void;
        revealSourceMatch: (_hit: SearchHit) => void;
        applyLogicEdit: (_e: LogicBlockEdit, _sv: LogicBlockSave) => void;
        revealChoiceMarker: (_id: string) => { placed: boolean; count: number; index: number };
        addPathPlaced: () => void;
        placeChoice: (_id: string) => void;
        revealInputMarker: (_id: string) => { placed: boolean; count: number; index: number };
        addCapturePlaced: () => void;
        placeInput: (_id: string) => void;
      }
    | undefined
  >();

  // Selecting an element opens the Inspector (and, on mobile, its tab).
  // The aside may be collapsed to its slim rail on desktop — an explicit
  // selection must SURFACE the panel, or the click lands invisibly (the same
  // dead-click `openComputed` already guarded against; hoisted here so EVERY
  // selection route is reliable). Clearing (`sel === null`) never re-opens it.
  function selectElement(sel: SceneSelection): void {
    selected = sel;
    view = sel ? 'inspect' : 'write';
    if (sel) inspectorPanel.setCollapsed(false);
  }
  /**
   * The markup column's ⚡ "Scene rules" shortcut. Owner-decided merge
   * (2026-08-08): it ACTIVATES the Rules lens rather than opening a scene-scoped
   * transient tab — that tab was the same Rules body with the choice sections
   * filtered out, so on a Scene with no choices it duplicated the lens exactly.
   * Rides the EXISTING `requestedLens` bridge (the one the stage's "edit details
   * →" chip uses); PerspectivePanel honours it and lands focus on the
   * Scene-rules heading. Surfacing the panel is this host's job, same as above.
   */
  function openSceneRules(): void {
    requestedLens.set('rules');
    inspectorPanel.setCollapsed(false);
    view = 'inspect'; // mobile: the rail is a separate tab
  }
  function clearSelection(): void {
    selected = null;
    if (view === 'inspect') view = 'write';
  }
  /**
   * Put the real control named by an onboarding step on screen.
   *
   * This changes presentation only: the tour may reveal Write or the Paths lens,
   * but it never creates content, Outputs, or Paths on the author's behalf. The
   * exported-ref shape matches `openComputed` below so the Builder remains the
   * one host coordinating cross-surface navigation.
   */
  export function prepareTourTarget(anchor: string): void {
    if (anchor === 'scene-editor') {
      view = 'write';
      return;
    }
    if (anchor !== 'add-path' && anchor !== 'connect-choice') return;

    requestedLens.set('paths');
    inspectorPanel.setCollapsed(false);
    inspectorAutoOverride.set(true);
    view = 'inspect';
  }

  // Context-aware routing (builder → editor): while this editor is open, the
  // Explorer's "New computed variable" / "Edit definition" land HERE — the
  // right-inspector hosts the definition (R3) instead of the canvas-level
  // floating panel. null = create a new definition. Exported-ref pattern, like
  // SceneSource.insertSnippet.
  export function openComputed(id: string | null): void {
    // `selectElement` now un-collapses the aside for every selection, so the
    // explicit setCollapsed(false) that used to live here is redundant.
    selectElement({ kind: 'computed', id });
  }
  // R1: the right-panel builder emitted a snippet — drop it at the markup caret
  // and collapse the builder back to Preview.
  function insertLogicBlock(snippet: string): void {
    sceneSource?.insertSnippet(snippet);
    clearSelection();
  }
  // R2: the builder SAVED an edit of an existing chip — rewrite that token's
  // span in place (verified against the live doc; cancel never reaches here).
  function applyLogicBlock(save: LogicBlockSave): void {
    const cfg = selected?.kind === 'logic-block' ? selected.cfg : undefined;
    if (cfg?.edit) sceneSource?.applyLogicEdit(cfg.edit, save);
    clearSelection();
  }
  // "Show me where this is clickable" — the scoped choice card's quoted label
  // was clicked. Route to SceneSource's live-doc reveal (scroll + flash the
  // marker, cycling placements). On mobile the markup is a separate tab, so flip
  // to Write or the flash lands off-screen. Returns the placement result so the
  // inspector row can show a transient hint ("1 of 2" / "renders as a button").
  function showChoiceMarker(id: string): { placed: boolean; count: number; index: number } {
    const res = sceneSource?.revealChoiceMarker(id) ?? { placed: false, count: 0, index: 0 };
    if (res.placed) view = 'write';
    return res;
  }
  // Core-model fix (dd-2026-07-09): the Paths lens delegates its "+ Add path" and
  // per-box "Place" through SceneSource so the box + its marker land together as
  // ONE undoable action (SceneSource reads the live editor caret/content). On
  // mobile the markup is a separate tab — flip to Write so the placement shows.
  function addPathPlaced(): void {
    sceneSource?.addPathPlaced();
    view = 'write';
  }
  function placeChoiceMarker(id: string): void {
    sceneSource?.placeChoice(id);
    view = 'write';
  }
  // Capture siblings (SLICE-3): add-capture-and-place, place-existing-capture, and
  // reveal-a-placed-capture — each routes through SceneSource so the box + its
  // `[…](input:id)` marker stay one undoable action and fire place-feedback.
  function addCapturePlaced(): void {
    sceneSource?.addCapturePlaced();
    view = 'write';
  }
  function placeCaptureMarker(id: string): void {
    sceneSource?.placeInput(id);
    view = 'write';
  }
  function showCaptureMarker(id: string): { placed: boolean; count: number; index: number } {
    const res = sceneSource?.revealInputMarker(id) ?? { placed: false, count: 0, index: 0 };
    if (res.placed) view = 'write';
    return res;
  }

  // A References row was clicked inside the inspector — close the open editor
  // INTENTIONALLY (the floating ComputedEditor host's pattern; an unsaved draft
  // never vanishes as a side effect of a background swap) and switch Scenes.
  function navigateToScene(sceneId: string): void {
    clearSelection();
    onnavigate?.(sceneId);
  }

  // A Mode TARGETS a Scene rendering, and `sceneMode` is its single source of
  // truth — no dual-write of `contentType:'slides'`. Live surfaces derive
  // slides-ness from the Mode (shared.isSlidesScene); storage coerces stored /
  // imported scenarios into agreement on load, so the player keeps its deck.
  function onModeChange(m: SceneModeId): void {
    // `mode` is derived from the store — the write alone updates the pill (P14).
    updateNodeData(nodeId, { sceneMode: m });
  }

  // One canonical Scene-title editor. Typing stays local until Enter/blur so a
  // completed rename produces one undo/collaboration operation, not one per key.
  let titleInputEl = $state<HTMLInputElement>();
  let titleDraft = $state('');
  let titleEditing = $state(false);
  let cancelingTitle = false;
  $effect(() => {
    if (node && !titleEditing) titleDraft = node.data.title ?? '';
  });

  function commitTitle(): void {
    if (!node) return;
    titleEditing = false;
    if (titleDraft !== (node.data.title ?? '')) updateNodeData(nodeId, { title: titleDraft });
  }

  function cancelTitle(): void {
    titleDraft = node?.data.title ?? '';
    titleEditing = false;
  }

  function handleTitleKeyDown(event: KeyboardEvent): void {
    const input = event.currentTarget as HTMLInputElement;
    const modifier = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const isUndo = modifier && key === 'z' && !event.shiftKey;
    const isRedo = modifier && ((key === 'z' && event.shiftKey) || key === 'y');

    if (isUndo || isRedo) {
      // A dirty draft still belongs to the browser's native input history. Once
      // clean, leave the input before traversing graph history so the title's
      // store-sync effect can reflect the restored node value.
      if (titleDraft !== (node?.data.title ?? '')) return;
      event.preventDefault();
      event.stopPropagation();
      input.blur();
      if (isUndo) onHistoryUndo?.();
      else onHistoryRedo?.();
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      input.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancelingTitle = true;
      cancelTitle();
      input.blur();
    }
  }

  export function focusTitle(): void {
    const input = titleInputEl;
    if (!input) return;
    titleEditing = true;
    input.focus();
    input.select();
    queueMicrotask(() => {
      if (document.activeElement === input) input.select();
    });
  }

  let searchRoot: HTMLElement;
  let revealSequence = 0;
  export async function revealSearchHit(hit: SearchHit): Promise<void> {
    const seq = ++revealSequence;
    const isCurrent = () =>
      searchRoot?.isConnected && seq === revealSequence && nodeId === hit.sceneId;
    if (!isCurrent()) return;
    if (hit.field === 'title' && titleInputEl) {
      titleEditing = true;
      selectSearchText(titleInputEl, hit);
      return;
    }
    if (hit.field === 'choice') {
      selected = null;
      view = 'inspect';
      if (asideCollapsed) toggleInspectorRail();
      requestedLens.set('paths');
      await tick();
      if (!isCurrent()) return;
      const input = [
        ...searchRoot.querySelectorAll<HTMLInputElement>('[data-search-choice-id]'),
      ].find((candidate) => candidate.dataset.searchChoiceId === hit.outputId);
      if (input) selectSearchText(input, hit);
      return;
    }
    if (hit.field === 'rendered') {
      if (layout !== 'center-stage' && asideCollapsed) toggleInspectorRail();
      requestPreviewReveal(null);
      await tick();
      if (!isCurrent()) return;
      for (const surface of searchRoot.querySelectorAll<HTMLElement>('[data-preview-content]')) {
        if (!surface.getClientRects().length) continue;
        const range = findRenderedSearchRange(surface, hit);
        if (!range) continue;
        range.startContainer.parentElement?.scrollIntoView({ block: 'nearest' });
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        return;
      }
      // Conditional text can be indexed at authoring time but absent from the
      // current Preview state. Prefer the source whenever it has the same text.
    }
    view = 'write';
    centerView = 'edit';
    await tick();
    if (isCurrent()) sceneSource?.revealSourceMatch(hit);
  }

  function selectSearchText(input: HTMLInputElement, hit: SearchHit) {
    input.focus();
    const from =
      input.value.slice(hit.from, hit.to) === hit.match ? hit.from : input.value.indexOf(hit.match);
    if (from >= 0) input.setSelectionRange(from, from + hit.match.length);
  }

  // Autofocus the title field for a freshly-created node. Guarded so it only
  // fires once per open: `onTitleFocused` flips the host's flag, which makes
  // `autofocusTitle` false again on the next read.
  $effect(() => {
    if (autofocusTitle && titleInputEl && node) {
      focusTitle();
      titleEditing = true;
      onTitleFocused?.();
    }
  });

  // ── resizable / collapsible right aside (desktop md:+ only) ────────────────
  // Was lg:+ (1024). Option D (owner, 2026-08-17) needs the RAIL layout to reach
  // the tablet band, because that band previously fell back to Write/Preview/
  // Inspect tabs — which is why a media Scene stopped being a stage at 1023px.
  // Both rails auto-collapse there (railsCollapseFor), so the centre keeps ~696px
  // at 768 rather than being squeezed by an expanded aside.
  // The applied width in px (null = the CSS default 40%). Restored from the
  // persisted panel store, clamped against the LIVE container so a width saved
  // on a wide monitor never swallows a narrow one. Mobile ignores all of this.
  // ── workspace topology ─────────────────────────────────────────────────────
  // Never read the setting raw: the arrangement is RESOLVED from the setting,
  // the Scene's Mode, and the viewport band (owner decision 2026-08-15 —
  // preview-tab by default, center-stage for Image/Video). One pure function
  // owns the precedence so it stays testable.
  let viewportWidth = $state(typeof window === 'undefined' ? 1440 : window.innerWidth);
  const layout = $derived(
    resolveWorkspaceTopology({
      setting: $settings.desktopLayout,
      mode,
      widthClass: widthClassFor(viewportWidth),
    })
  );

  /** The centre switch: does the middle show the Preview or the source? */
  let centerView = $state<'edit' | 'preview'>('edit');

  // In a media Scene the STAGE is the editor — regions are drawn on it — so the
  // centre opens on the Preview there and on the source for prose. Keyed on the
  // Scene and its Mode so opening another Scene (or switching Mode into Image)
  // re-evaluates, while a deliberate toggle within one Scene still sticks.
  let centerViewKey: string | undefined;
  $effect(() => {
    const key = `${nodeId}:${mode}`;
    if (key === centerViewKey) return;
    centerViewKey = key;
    centerView = isMediaMode(mode) ? 'preview' : 'edit';
  });
  const centerShowsPreview = $derived(layout === 'center-stage' && centerView === 'preview');

  // WHERE the Edit/Preview switch lives (Lab axis). Normalised here rather than
  // trusted raw: the store can hold anything a hand-edited localStorage blob put
  // there, and an unknown value must not silently hide every placement.
  const placement = $derived(normalizeEditPreviewPlacement($settings.editPreviewPlacement));

  // `p` toggles Edit ⇄ Preview. Available in EVERY placement, not just
  // `keyboard-only` — a shortcut is useful regardless of where the button is, and
  // `keyboard-only` simply means no visible control rather than a different
  // behaviour. Bare key, guarded the same way the builder's bare `n` is: never
  // while typing, and never as a chord that would collide with browser or OS
  // bindings (Ctrl+Shift+E is devtools in both Firefox and Chrome).
  function onWindowKey(e: KeyboardEvent) {
    if (layout !== 'center-stage') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.toLowerCase() !== 'p') return;
    const t = e.target as HTMLElement | null;
    if (
      t &&
      (t.tagName === 'INPUT' ||
        t.tagName === 'TEXTAREA' ||
        t.isContentEditable ||
        t.closest('.cm-editor'))
    )
      return;
    e.preventDefault();
    toggleCenterView(centerView === 'preview' ? 'edit' : 'preview');
  }
  // Publish the width decision for the Explorer, which lives in the shell and
  // cannot see it. Set from an effect so the store write is not a render side
  // effect of a derived.
  /**
   * Focus mode (Lab axis, owner 2026-08-19). The report: "Deep-work space is
   * CRAMPED — a logic block with a lot in it + the player-preview below forces
   * scroll-WITHIN the logic block; the only ways to get room are the
   * drag-resize handle or collapse-to-side."
   *
   * How much should vanish is a matter of taste under real work, so the shapes
   * ship side by side rather than one being guessed: `hide-rails` steps both
   * rails aside, `centre-only` takes the preview too.
   *
   * Engaged state is DISPLAY-ONLY and never written back to the panel stores —
   * the same discipline `railsAutoCollapsed` documents. Leaving focus therefore
   * restores exactly the rails the author had, including ones they had already
   * collapsed themselves.
   */
  const focusAvailable = $derived($settings.focusMode !== 'off');
  const focusHidesPreview = $derived($focusEngaged && $settings.focusMode === 'centre-only');

  // A setting change must not strand the author inside a mode that no longer
  // exists — turning focus off in Settings leaves focus. Same for leaving the
  // editor, so the next Scene never opens mysteriously stripped.
  $effect(() => {
    if (!focusAvailable && $focusEngaged) focusEngaged.set(false);
  });
  onDestroy(() => focusEngaged.set(false));

  $effect(() => {
    railsAutoCollapsed.set(railsCollapseFor(layout, widthClassFor(viewportWidth)) || $focusEngaged);
  });
  /**
   * Narrow-width rail visibility. Normally the rail carries BOTH the Inspector
   * and the Preview, so it shows for either tab. Under `center-stage` the
   * Preview lives in the middle instead, so a rail that still claimed the width
   * on the Preview tab would squeeze the stage to nothing.
   */
  const asideNarrowVisible = $derived(
    layout === 'center-stage' ? view === 'inspect' : view !== 'write'
  );
  /** Full Preview suppresses the editor's own chrome — rail, switch, mode bar. */

  // A lens asking to show something must not land on a hidden Preview. Only
  // navigation intent moves the view; ordinary value editing never does.
  $effect(() => {
    if (layout !== 'center-stage') return;
    const pending = $previewRevealRequest;
    if (!pending || pending.intent !== 'navigation') return;
    consumeRevealRequest();
    centerView = 'preview';
    clearPreviewUnseen();
  });

  // …and the SAME request has to move the HOST view, in EVERY topology.
  //
  // The effect above is gated on `center-stage`, which was fine while only a
  // lens asked for a reveal — but Video is `center-stage` only down to 1024px
  // and becomes `preview-tab` below it, so at a narrower width a navigation
  // reveal moved nothing the author could see. That is exactly what the owner
  // hit clicking the video-stage chip: "in local host when I clicked on it it
  // did nothing." The rung changed and the Preview it pointed at was on a tab
  // nobody was looking at.
  //
  // SUBSCRIBE rather than read the store in an effect, and deliberately do NOT
  // consume: `PreviewTabRail` consumes the request to raise its own tab, and an
  // effect reading the current value races with that reset and usually loses.
  // Setting `view` is idempotent, so both handlers can act on the same request.
  $effect(() =>
    previewRevealRequest.subscribe((pending) => {
      if (!pending || pending.intent !== 'navigation') return;
      view = 'preview';
    })
  );

  // Leaving Full drops to Clean first; leaving Clean returns to writing.
  function toggleCenterView(next: 'edit' | 'preview'): void {
    centerView = next;
    if (next === 'preview') clearPreviewUnseen();
  }

  let splitEl = $state<HTMLDivElement>();
  let asideEl = $state<HTMLElement>();
  let asideWidth = $state<number | null>(null);
  // Collapsed by the author, OR auto-collapsed to keep the centre stage at the
  // tablet band. The auto half never touches the persisted store — see
  // `railsAutoCollapsed`.
  let asideCollapsed = $derived(
    $inspectorPanel.collapsed || ($railsAutoCollapsed && !$inspectorAutoOverride)
  );

  /**
   * Toggle what the author can SEE, not just the stored flag.
   *
   * The handle used to call `toggleCollapsed()`, which flips a flag the width
   * term then overrides — so at the tablet band the rail stayed shut and the
   * click looked broken. Expanding therefore also overrides the width default;
   * collapsing drops the override, so the automatic behaviour resumes.
   */
  function toggleInspectorRail(): void {
    if (asideCollapsed) {
      inspectorPanel.setCollapsed(false);
      inspectorAutoOverride.set(true);
    } else {
      inspectorPanel.setCollapsed(true);
      inspectorAutoOverride.set(false);
    }
  }
  function asideMax(): number {
    return inspectorMaxWidth(splitEl?.clientWidth ?? 0);
  }
  function measureAside(): number {
    return asideEl?.getBoundingClientRect().width ?? INSPECTOR_MIN;
  }
  $effect(() => {
    const stored = $inspectorPanel.width;
    asideWidth = stored === null ? null : clampPanelWidth(stored, INSPECTOR_MIN, asideMax());
  });
</script>

<!-- The viewport band feeds the topology resolver: a tablet cannot fit a centre
     stage beside a rail, so it falls back to the tabbed rail. This is an
     override, not a re-choice — widening restores the resolved topology. -->
<svelte:window bind:innerWidth={viewportWidth} onkeydown={onWindowKey} />

<!-- Fills the builder's canvas region only (Explorer left, toolbar above, status bar
     below — all the builder's). -->
<section
  bind:this={searchRoot}
  class="absolute inset-0 flex flex-col bg-surface text-[13px] leading-relaxed text-fg"
>
  <!-- Mode selector ABOVE the Scene (host owns the row; AiryModeBar renders the pills).
       The editable Scene name leads the row like a title — renaming here is the same
       rename as on the canvas/tab. -->
  <!-- Two parts, deliberately: the SCROLLING half (Scene name + Mode pills) and
       the PINNED half (Test this scene, and the centre switch when it applies).
       The whole row used to scroll as one, so at a narrow width the actions
       slid off the right edge and had to be chased — the owner's report. What
       overflows now is the part you can afford to scroll. -->
  <div
    data-region="mode-bar"
    class="flex flex-none items-center gap-3 border-b border-border px-3 py-2 text-[12.5px] sm:px-5"
  >
    <!-- No edge fade here, deliberately. This half ends where the PINNED actions
         begin, so a fade would paint a grey step against a button rather than
         over vanishing content — the owner saw exactly that seam.

         2026-08-17 — this row WRAPS; it does not scroll. It used to scroll with
         the scrollbar hidden (a persistent grey gutter on platforms without
         overlay scrollbars), on the assumption that "the pills stay reachable by
         scroll, wheel and keyboard". That assumption was wrong: with no visible
         scrollbar and no horizontal wheel, a mouse user simply cannot reach a
         clipped pill. Below ~1100px `Custom` fell off the end and became
         unreachable (owner report). Primary navigation must never sit behind an
         undiscoverable scroll, so the row now grows a second line instead of
         hiding anything. Taller beats unreachable. -->
    <div
      data-region="mode-bar-scroll"
      class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5"
    >
      {#if node}
        <input
          bind:this={titleInputEl}
          type="text"
          bind:value={titleDraft}
          onfocus={() => (titleEditing = true)}
          onblur={() => {
            if (cancelingTitle) {
              cancelingTitle = false;
              return;
            }
            commitTitle();
          }}
          onkeydown={handleTitleKeyDown}
          placeholder="Untitled scene"
          aria-label="Scene name"
          title="Rename this Scene"
          class="min-w-[8ch] max-w-[28ch] border-b border-transparent bg-transparent px-0.5 py-0.5 text-[13px] font-semibold tracking-tight text-fg transition-colors [field-sizing:content] placeholder:font-normal placeholder:text-fg-faint hover:border-border focus:border-accent focus:outline-none"
        />
        <span class="h-4 w-px bg-border" aria-hidden="true"></span>
      {/if}
      <!-- The eyebrow is the first thing to go when space is tight: the pills
         below it already say what they are. -->
      <span
        class="hidden whitespace-nowrap text-[11px] uppercase tracking-wider text-fg-faint xl:inline"
        >Authoring mode</span
      >
      {#if node && scenario}
        <AiryModeBar {node} {scenario} {mode} {onModeChange} />
      {/if}
    </div>

    <!-- Focus (Lab axis). Only rendered when the author opted into a shape, so
         the header gains nothing for anyone who has not. Labelled by what it
         WILL do, and pressed-state + Escape make leaving obvious — a mode that
         hides your panels must never feel like a bug. -->
    {#if focusAvailable}
      <div class="hidden flex-none md:block">
        <button
          type="button"
          data-focus-toggle
          aria-pressed={$focusEngaged}
          onclick={() => focusEngaged.set(!$focusEngaged)}
          title={$focusEngaged
            ? 'Leave focus (Escape)'
            : $settings.focusMode === 'centre-only'
              ? 'Focus: hide both rails and the preview'
              : 'Focus: hide both rails'}
          class="rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors {$focusEngaged
            ? 'bg-accent/15 text-accent'
            : 'text-fg-muted hover:text-fg'}"
        >
          {$focusEngaged ? 'Leave focus' : 'Focus'}
        </button>
      </div>
    {/if}

    {#if node && scenario && onTestScene}
      <div class="flex-none">
        <TestSceneButton {scenario} {nodeId} onLaunch={onTestScene} />
      </div>
    {/if}
    <!-- MODEL 2's centre switch. Deliberately NOT a "preview toggle": the ladder
         inside the Preview header owns Clean vs Full, this only says which
         surface the middle shows. Test Scene above remains the real Player.
         WHERE it sits is a Lab axis now — this is only the `mode-bar` placement;
         the others render beside (or as) the surface heading instead. -->
    {#if layout === 'center-stage' && placement === 'mode-bar'}
      <div class="hidden md:block">
        <EditPreviewSwitch view={centerView} onchange={toggleCenterView} />
      </div>
    {/if}
  </div>

  <!-- Mobile-only region switch (the desktop split shows everything at once). -->
  <div class="flex flex-none items-center gap-5 border-b border-border px-4 md:hidden">
    {#each [{ id: 'write', label: 'Write' }, { id: 'preview', label: 'Preview' }, { id: 'inspect', label: 'Inspector' }] as t (t.id)}
      <button
        type="button"
        onclick={() => (view = t.id as typeof view)}
        class="-mb-px border-b-2 py-2.5 text-[12.5px] font-medium transition-colors {view === t.id
          ? 'border-accent text-fg'
          : 'border-transparent text-fg-faint hover:text-fg-muted'}"
        aria-pressed={view === t.id}
      >
        {t.label}
      </button>
    {/each}
  </div>

  <!-- PERSISTENT SPLIT — markup source (left) beside the live Preview (right).
       The shared border carries a drag handle (desktop): resize the aside,
       double-click to reset, chevron to collapse it to a slim rail so the
       markup center gets the full width. Width persists via inspectorPanel. -->
  <div class="flex min-h-0 flex-1" bind:this={splitEl}>
    <main
      class="min-h-0 min-w-0 flex-1 overflow-auto {view === 'write'
        ? 'block'
        : 'hidden'} md:block {centerShowsPreview ? 'md:hidden' : ''}"
    >
      <SceneSource
        bind:this={sceneSource}
        {nodeId}
        {selected}
        onselect={selectElement}
        onscenerules={openSceneRules}
        sceneMode={mode}
        centerView={layout === 'center-stage' ? centerView : null}
        {placement}
        onCenterView={toggleCenterView}
      />
    </main>
    {#if layout === 'center-stage' && node}
      <!-- MODEL 2 (DEV prototype) — the Preview as the CENTRE stage. Always
           mounted and merely hidden while writing: a remount here would drop
           scroll, media playhead, and in-progress region geometry, which is the
           documented way every switched preview fails. -->
      <!-- Below `lg` the rail is the Inspector alone, so this centre stage is
           also what the host's narrow Preview tab shows — without this the tab
           would exist with nothing behind it (found in the Phase C sweep). -->
      <div
        data-region="center-preview"
        class="min-h-0 min-w-0 flex-1 flex-col overflow-hidden {view === 'preview' &&
        !focusHidesPreview
          ? 'flex'
          : 'hidden'} {centerShowsPreview && !focusHidesPreview ? 'md:flex' : 'md:hidden'}"
      >
        <PreviewSection
          {node}
          {mode}
          view="preview"
          showLadder
          {centerView}
          {placement}
          onCenterView={toggleCenterView}
        />
      </div>
    {/if}
    {#if !asideCollapsed}
      <PanelResizeHandle
        class="hidden md:block"
        label="Resize the Inspector"
        side="right"
        min={INSPECTOR_MIN}
        max={asideMax}
        value={asideWidth}
        measure={measureAside}
        onresize={(px) => (asideWidth = px)}
        oncommit={(px) => inspectorPanel.setWidth(px)}
        onreset={() => inspectorPanel.setWidth(null)}
        oncollapse={() => inspectorPanel.setCollapsed(true)}
        collapseLabel="Collapse the Inspector"
      />
    {/if}
    <aside
      bind:this={asideEl}
      style:--aside-w={asideWidth !== null && !asideCollapsed ? `${asideWidth}px` : undefined}
      class="min-h-0 w-full overflow-hidden md:flex-none md:border-l md:border-border {asideCollapsed
        ? 'md:w-9'
        : 'md:w-[var(--aside-w,40%)] md:min-w-[300px] md:max-w-[60%]'} {asideNarrowVisible
        ? 'block'
        : 'hidden'} md:block"
    >
      <!-- The full panel — always the mobile Preview/Inspect body; hidden on
           desktop only while collapsed to the rail. -->
      <div class="flex h-full min-h-0 flex-col {asideCollapsed ? 'md:hidden' : ''}">
        <!-- INSPECTOR handle — the symmetric twin of the Explorer's clickable
             word (owner, 2026-08-17: "there's nothing that says inspector that
             you can click to collapse or expand"). The collapse itself already
             existed and the collapsed slim rail could expand again; what was
             missing was the way IN — so the panel could only be collapsed from
             the resize handle, which is not where anyone looks. Desktop only:
             the narrow layout has the host's Write/Preview/Inspect row and no
             rail to collapse. Same treatment as Explorer — the label IS the
             button, a real <button> for Enter/Space and focus, with only a
             quiet cursor + hover cue. -->
        <div class="hidden flex-none items-center border-b border-border px-4 py-1.5 md:flex">
          <button
            type="button"
            onclick={toggleInspectorRail}
            aria-expanded={!asideCollapsed}
            aria-label={asideCollapsed ? 'Expand the Inspector' : 'Collapse the Inspector'}
            title={asideCollapsed ? 'Expand the Inspector' : 'Collapse the Inspector'}
            data-inspector-handle
            class="cursor-pointer rounded text-[11px] font-semibold uppercase tracking-[0.14em] text-fg-muted transition-colors hover:text-fg focus-visible:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
            >Inspector</button
          >
        </div>
        <div class="min-h-0 flex-1">
          {#if node}
            {#if layout === 'center-stage'}
              <!-- MODEL 2 (DEV prototype): the Preview has moved to the centre
                 stage, so the rail is the Inspector and nothing else. -->
              <InspectorRail
                {node}
                selection={selected}
                view={view === 'inspect' ? 'inspect' : 'preview'}
                onclear={clearSelection}
                onselect={selectElement}
                oninsert={insertLogicBlock}
                onapply={applyLogicBlock}
                onnavigate={navigateToScene}
                onshowmarker={showChoiceMarker}
                onplace={placeChoiceMarker}
                onaddpath={addPathPlaced}
                onrevealcapture={showCaptureMarker}
                onplacecapture={placeCaptureMarker}
                onaddcapture={addCapturePlaced}
                {initialLens}
                onlenschange={(lens) => onLensChange?.(nodeId, lens)}
              />
            {:else if layout === 'preview-tab'}
              <!-- MODEL 3 (DEV prototype): Preview joins the rail's tab set and
                 takes the full rail height when active. -->
              <PreviewTabRail
                {node}
                {mode}
                selection={selected}
                view={view === 'inspect' ? 'inspect' : 'preview'}
                onclear={clearSelection}
                onselect={selectElement}
                oninsert={insertLogicBlock}
                onapply={applyLogicBlock}
                onnavigate={navigateToScene}
                onshowmarker={showChoiceMarker}
                onplace={placeChoiceMarker}
                onaddpath={addPathPlaced}
                onrevealcapture={showCaptureMarker}
                onplacecapture={placeCaptureMarker}
                onaddcapture={addCapturePlaced}
                {initialLens}
                onlenschange={(lens) => onLensChange?.(nodeId, lens)}
              />
            {:else if layout === 'split'}
              <!-- Opt-in split variant (default OFF): the preview owns its own
                 height track so opening a logic block never shoves it. Same
                 props as the panes container below — the two differ only in
                 geometry (deep-dive 1: one work-pane, two containers). -->
              <RightRailSplit
                {node}
                {mode}
                selection={selected}
                view={view === 'inspect' ? 'inspect' : 'preview'}
                onclear={clearSelection}
                onselect={selectElement}
                oninsert={insertLogicBlock}
                onapply={applyLogicBlock}
                onnavigate={navigateToScene}
                onshowmarker={showChoiceMarker}
                onplace={placeChoiceMarker}
                onaddpath={addPathPlaced}
                onrevealcapture={showCaptureMarker}
                onplacecapture={placeCaptureMarker}
                onaddcapture={addCapturePlaced}
                {initialLens}
                onlenschange={(lens) => onLensChange?.(nodeId, lens)}
              />
            {:else}
              <InspectPreview
                {node}
                {mode}
                selection={selected}
                view={view === 'inspect' ? 'inspect' : 'preview'}
                onclear={clearSelection}
                onselect={selectElement}
                oninsert={insertLogicBlock}
                onapply={applyLogicBlock}
                onnavigate={navigateToScene}
                onshowmarker={showChoiceMarker}
                onplace={placeChoiceMarker}
                onaddpath={addPathPlaced}
                onrevealcapture={showCaptureMarker}
                onplacecapture={placeCaptureMarker}
                onaddcapture={addCapturePlaced}
                {initialLens}
                onlenschange={(lens) => onLensChange?.(nodeId, lens)}
              />
            {/if}
          {/if}
        </div>
      </div>
      {#if asideCollapsed}
        <!-- slim rail (desktop): the WHOLE rail is one expand target — the chevron
             AND the vertical "Inspector" word both uncollapse, exactly as the
             Explorer's does. The word used to be an inert `aria-hidden` span, so
             clicking the obvious thing did nothing (owner, 2026-08-17: "the whole
             word inspector on hover needs to be like explorer where it actually
             expands out"). Same structure, same hover and focus treatment. -->
        <div class="hidden min-h-0 h-full flex-col items-center pt-2 md:flex">
          <button
            type="button"
            aria-label="Expand the Inspector"
            title="Expand the Inspector"
            data-inspector-expand
            onclick={toggleInspectorRail}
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
                <path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </span>
            <span
              class="text-[10px] font-semibold uppercase tracking-[0.14em] [writing-mode:vertical-rl]"
              >Inspector</span
            >
          </button>
        </div>
      {/if}
    </aside>
  </div>
</section>
