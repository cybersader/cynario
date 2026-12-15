<script lang="ts">
  // Airy Scene editor — SLICE 3 (+ L2). The markup-centric Scene source: the
  // CENTER authoring column. ONE markup surface (a real CodeMirror editor + the
  // acting MarkupToolbar). There are NO Markup / Bindings / Logic primary tabs
  // here — bindings & logic emboss from the markup and live as right-rail lenses.
  // There is NO Format select either (the Mode owns rendering). Calm/airy,
  // document-width column.
  //
  // dd-2026-07-07, L2/L3: the below-markup CHOICES *and* INPUT sections are
  // RETIRED from the center — both now live in the rail's Paths lens (PathsLens →
  // InputsSection). The center authors the SUBSTRATE ONLY: markup + its chips /
  // preview (incl. the `[label](input:id)` placement marker) — no boxes below it.
  //
  // Reuses: CodeMirrorEditor (value / onchange / insert).
  import { get } from 'svelte/store';
  import { onDestroy } from 'svelte';
  import { registerProseFlush } from '@/lib/editorFlush';
  import { tick } from 'svelte';
  import {
    currentScenario,
    updateNodeProse,
    addPlacedChoice,
    addPlacedInput,
    placeChoiceMarker,
    placeInputMarker,
  } from '@/stores/scenarioStore';
  import { settings, updateSetting, PATH_LABELS } from '@/stores/settingsStore';
  import { engineForScenario } from '@/lib/markup/parser';
  import type { SearchHit } from '@/lib/builderSearch';
  import { getChoice } from '@/types/scenario';
  import CodeMirrorEditor from '@/components/CodeMirrorEditor.svelte';
  import { type LogicBlockCfg, type SceneSelection } from '../shared';
  import MarkupToolbar from './MarkupToolbar.svelte';
  import EditPreviewSwitch from './EditPreviewSwitch.svelte';
  import type { EditPreviewPlacement } from '@/stores/settingsStore';
  import { capabilitiesFor } from './markupCapabilities';
  import { rendersAsSlides, type SceneModeId } from './modes';
  import {
    logicChips,
    chipEditFor,
    planLogicBlockEdit,
    type ChipClick,
    type ChoiceClick,
    type ChoiceResolution,
    type InputClick,
    type InputResolution,
    type LogicBlockEdit,
    type LogicBlockSave,
  } from './logicChips';
  import { markdownPreview } from './markdownPreview';
  import { previewStage, requestPreviewReveal } from './previewStage';
  import { choiceMarkerOccurrences, inputMarkerOccurrences } from '@/lib/markup/choiceMarkers';
  import { signalPlacement, type PlacementKind } from './placementFeedback';
  import { splitPlacedChoices, showsChoiceButtons } from './choicePreview';
  import AdoptionPanel from './AdoptionPanel.svelte';
  import { reconcileScene, adoptableCount, hasFindings } from '@/lib/markup/reconcile';
  // Only the input-placement chip resolution remains here (the marker is
  // substrate); the input AUTHORING section relocated to the rail (dd L3).
  import { isInputOutput } from '../inputsLogic';

  let {
    nodeId,
    // Retained in the public API (the host passes it) but no longer read here:
    // its ONLY consumer was the ⚡ button's selected-state highlight, and the ⚡
    // no longer opens a selection (2026-08-08 merge). Same underscore idiom as
    // `sceneMode` below.
    selected: _selected = null,
    onselect,
    onscenerules,
    // Does NOT drive the markup VIEW (chips / live preview / Full raw) — that
    // decoupled to the global preference and rides across every Mode. It is read
    // for ONE thing: whether this Mode reaches the reader as choice BUTTONS, and
    // so whether the unplaced-choice preview below the markup is truthful
    // (see `showsChoiceButtons` — spatial Modes draw regions, not buttons).
    sceneMode = 'decision',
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
    nodeId: string;
    /** The element the right-rail takeover is bound to (host context; unread here). */
    selected?: SceneSelection;
    /** Bubble a selection up to the host (a choice chip → its definition takeover). */
    onselect?: (_sel: SceneSelection) => void;
    /**
     * The ⚡ shortcut in the Markup header. Owner-decided merge (2026-08-08): the
     * SCENE scope no longer opens a transient tab of its own — that tab was the
     * Rules lens with the choice sections filtered out, i.e. pixel-identical to
     * the Rules lens on a Scene with no choices. The host now ACTIVATES the Rules
     * lens (via the `requestedLens` bridge) and lands on its Scene-rules section.
     * The CHOICE scope keeps its transient tab — it adds the "Goes to" retarget
     * affordance the lens rows don't carry.
     */
    onscenerules?: () => void;
    /** The host's authoring Mode. Informational: the markup VIEW (chips /
     * live-preview / Full-raw) follows the global preference in EVERY Mode,
     * Custom included — it no longer hard-gates on the mode. */
    sceneMode?: SceneModeId;
    /** Current centre surface, or null when this is not the centre stage. */
    centerView?: 'edit' | 'preview' | null;
    placement?: EditPreviewPlacement;
    onCenterView?: (_next: 'edit' | 'preview') => void;
  } = $props();

  const canSwitch = $derived(centerView !== null && !!onCenterView);

  function selectChoice(outputId: string) {
    onselect?.({ kind: 'choice', outputId });
  }
  // R1: picking an Insert preset opens the logic-block BUILDER in the right rail
  // (a selection), instead of an inline tray that shifts this markup editor down.
  function openLogicBuilder(cfg: LogicBlockCfg) {
    onselect?.({ kind: 'logic-block', cfg });
  }

  const scenario = $derived($currentScenario);
  const node = $derived(scenario?.nodes.find((n) => n.id === nodeId));

  // ── Paste-adoption (dd-2026-07-09) — a QUIET banner when the markup carries
  // references with no writable home yet (dangling choice/input markers,
  // undeclared vars, unknown construct tags). Derived LIVE from the committed
  // content — like the broken chips, it covers EVERY edit path (paste, hand-type,
  // deleting an output), not just paste. Pure scan; nothing executes. The banner
  // opens the ONE explicit adoption panel; adoption creates trusted homes and the
  // findings recompute away.
  // ── UNPLACED-CHOICE PREVIEW (owner, 2026-08-16) ───────────────────────────
  // The WYSIWYM treatment reaching the Scene's choices. A choice the markup
  // PLACES is previewed at its marker (the inline chip); a choice with no marker
  // has nowhere inline to sit, so it previews here — below the markup, mirroring
  // the renderer's own "unplaced choices render at the end" rule.
  //
  // Reconciling with dd-2026-07-07 L2/L3 (which RETIRED the below-markup choices
  // section to the rail's Paths lens): what was retired is the AUTHORING box —
  // editing a label, retargeting, deleting. None of that returns. This is a
  // read-only preview of appearance, and it is deliberately INERT as a choice:
  // clicking one opens that choice's Inspector, exactly like clicking its chip.
  // The center still authors the substrate only; the rail still owns editing.
  const choiceSplit = $derived(splitPlacedChoices(node?.data.content ?? '', node ?? null));
  const previewChoices = $derived(showsChoiceButtons(sceneMode) ? choiceSplit.unplaced : []);

  // `engine` (declared below) is the stamped engine; Markdoc adds the
  // malformed-tag warning (the participant sees the withheld notice instead).
  const report = $derived(reconcileScene(node?.data.content, node, scenario, engine));
  const findingCount = $derived(adoptableCount(report));
  let showAdopt = $state(false);
  // Auto-close the panel once everything's wired (no adoptable + no info rows).
  $effect(() => {
    if (!hasFindings(report)) showAdopt = false;
  });

  // ── the real markup editor (debounced commit) ─────────────────────────────
  let editor = $state<
    | {
        insert: (_t: string) => void;
        focus: () => void;
        getValue: () => string;
        setCursor: (_pos: number) => void;
        applyChanges: (_c: readonly { from: number; to: number; insert: string }[]) => void;
        flashRange: (_from: number, _to: number) => void;
        getInsertion: (_focusGated?: boolean) => { content: string; at: number | null };
      }
    | undefined
  >();

  export function revealSourceMatch(hit: SearchHit): void {
    const source = node?.data.content ?? '';
    const live = editor?.getValue();
    if (live === undefined) return;
    const normalized = hit.match.replace(/\r\n?/g, '\n');
    let from = source.slice(0, hit.from).replace(/\r\n?/g, '\n').length;
    if (hit.field === 'rendered' || live.slice(from, from + normalized.length) !== normalized) {
      if (!normalized) return;
      from = live.indexOf(normalized);
    }
    if (from >= 0) editor?.flashRange(from, from + normalized.length);
  }

  // ── add-path-and-place / place-existing (dd-2026-07-09 core-model fix) ──────
  // The Paths lens delegates its "+ Add path" and per-box "Place" here so the box
  // and its `[…](choice:id)` marker land as ONE undoable action. Both read the
  // LIVE editor (content + caret-when-focused) and commit through the store — the
  // marker is spliced by the store op, then the editor's value→doc re-sync brings
  // it into view (the echo is swallowed by onContentChange's guard below).
  function insertionPoint(focusGated = true): { content: string; at: number | null } {
    return editor?.getInsertion(focusGated) ?? { content: node?.data.content ?? '', at: null };
  }
  /** NEW path (rail): mint the output AND place its marker as one transaction. */
  export function addPathPlaced(): void {
    if (!node) return;
    const out = addPlacedChoice(
      nodeId,
      { type: 'button', label: `New ${PATH_LABELS.pathLower}` },
      insertionPoint()
    );
    afterPlace(out.id, 'choice');
  }
  /** EXISTING output (rail): place its marker inline as one node:update. */
  export function placeChoice(outputId: string): void {
    placeChoiceById(outputId, true);
  }
  /** NEW capture (Paths lens): mint the input Output + capture wiring AND place
   *  its `[label](input:id)` marker as one transaction (mirrors addPathPlaced). */
  export function addCapturePlaced(): void {
    if (!node) return;
    const out = addPlacedInput(nodeId, insertionPoint());
    afterPlace(out.id, 'input');
  }
  /** BLOCKS-1 — one-click "Multiple choice" block: mint an ENUM capture with
   *  neutral starter options AND place its marker as ONE undoable step (the
   *  enum-seed variant of addCapturePlaced). The enum/multi render already exists,
   *  so this is compose-only — no new render path. */
  export function addMultipleChoicePlaced(): void {
    if (!node) return;
    const out = addPlacedInput(nodeId, insertionPoint(), 'Add multiple choice', {
      type: 'enum',
      label: 'Choose one',
      options: ['Option A', 'Option B', 'Option C'],
    });
    afterPlace(out.id, 'input');
  }
  /** EXISTING capture (Paths lens): place its input marker inline (one node:update). */
  export function placeInput(outputId: string): void {
    placeInputById(outputId, true);
  }
  // The ONE insertion route the Paths-lens "Place" and the toolbar "Place capture
  // field" share — the input sibling of `placeChoiceById`. Same focus-gating: the
  // rail appends when unfocused; the toolbar drops at the retained caret.
  function placeInputById(outputId: string, focusGated: boolean): void {
    const out = (node?.data.outputs ?? []).find((o) => o.id === outputId);
    if (!out) return; // fail-closed: nothing to place
    placeInputMarker(nodeId, outputId, out.label, insertionPoint(focusGated));
    afterPlace(outputId, 'input');
  }
  // The ONE insertion route both the Paths-lens "Place" and the in-editor
  // MarkupToolbar "Place choice" share (task §3). `focusGated` is the only
  // difference: the rail appends when unfocused; the toolbar (which blurs the
  // editor on click) drops at the RETAINED caret — the "at my cursor" affordance.
  function placeChoiceById(outputId: string, focusGated: boolean): void {
    const out = (node?.data.outputs ?? []).find((o) => o.id === outputId);
    if (!out) return; // fail-closed: nothing to place
    placeChoiceMarker(nodeId, outputId, out.label, insertionPoint(focusGated));
    afterPlace(outputId, 'choice');
  }
  /** MarkupToolbar "Place choice" — same store route, at the retained caret. */
  function placeChoiceFromToolbar(outputId: string): void {
    placeChoiceById(outputId, false);
  }
  /** MarkupToolbar "Place capture field" — the input sibling of the choice place
   *  route (its own store op so it's atomic + undoable AND fires the same feedback). */
  function placeInputFromToolbar(outputId: string): void {
    placeInputById(outputId, false);
  }

  // Owner-decided place-feedback (2026-07-10): once the marker is committed,
  // scroll to + flash it in the EDITOR and signal the PREVIEW (which flashes the
  // rendered element, or shows an honest "not visible right now" note). The store
  // commit is synchronous, but the editor's value→doc re-sync runs on the next
  // tick — so await it before reading the live doc for the flash / the preview's
  // re-render. Fires for EVERY place route (add-path, Paths lens, toolbar).
  async function afterPlace(id: string, kind: PlacementKind): Promise<void> {
    await tick();
    if (kind === 'choice') revealChoiceMarker(id);
    else revealMarker(inputMarkerOccurrences(editor?.getValue() ?? '', id));
    signalPlacement(id, kind);
  }

  // ── "show me where this is clickable" (dd-2026-07-08) — reveal + flash the
  // `[label](choice:id)` placement(s) of one output id in the LIVE source. The
  // scoped choice card's quoted label routes here through the host ref. Cycle
  // state is per-id so repeated clicks step through multiple placements; it's
  // reset lazily off the live doc (a since-deleted marker just shrinks the ring).
  let markerCycle: Record<string, number> = {};
  export function revealChoiceMarker(id: string): {
    placed: boolean;
    count: number;
    index: number;
  } {
    const doc = editor?.getValue() ?? node?.data.content ?? '';
    const occ = choiceMarkerOccurrences(doc, id);
    if (occ.length === 0) return { placed: false, count: 0, index: 0 };
    const next = ((markerCycle[id] ?? -1) + 1) % occ.length;
    markerCycle = { ...markerCycle, [id]: next };
    const m = occ[next];
    editor?.flashRange(m.from, m.to);
    return { placed: true, count: occ.length, index: next + 1 };
  }
  // Flash the FIRST of a set of marker occurrences — the no-cycle sibling used by
  // the input place-feedback path (a fresh place has one occurrence; re-placing an
  // input points at its first, matching the choice reveal's occ[0] default).
  function revealMarker(occ: { from: number; to: number }[]): void {
    if (occ.length) editor?.flashRange(occ[0].from, occ[0].to);
  }
  // Capture sibling of revealChoiceMarker — reveal + flash the `[label](input:id)`
  // placement(s) of one capture in the LIVE source, cycling multiples. Drives the
  // Paths lens capture row's "In text" jump (dd-2026-07-10 capture split).
  export function revealInputMarker(id: string): {
    placed: boolean;
    count: number;
    index: number;
  } {
    const doc = editor?.getValue() ?? node?.data.content ?? '';
    const occ = inputMarkerOccurrences(doc, id);
    if (occ.length === 0) return { placed: false, count: 0, index: 0 };
    const next = ((markerCycle[id] ?? -1) + 1) % occ.length;
    markerCycle = { ...markerCycle, [id]: next };
    const m = occ[next];
    editor?.flashRange(m.from, m.to);
    return { placed: true, count: occ.length, index: next + 1 };
  }
  // Exposed so the host can drop a right-rail logic-block builder's output at the
  // markup caret (CodeMirror keeps the last selection even while unfocused, so
  // the snippet lands where the author left off). Used by AiryEditor.
  export function insertSnippet(snippet: string) {
    editor?.insert(snippet);
  }

  // ── R2: collapsed logic-block CHIPS (Collapsed ⇄ Full raw) ────────────────
  // Chips are a pure DECORATION over the one source: the doc never changes, a
  // token under the cursor reveals raw (Obsidian Live Preview), and the whole
  // scene flips to plain raw via the header toggle. This VIEW is decoupled from
  // the Mode — it follows ONE global preference and rides across every Mode,
  // Custom included. The raw floor stays intact as a DEFAULT/preference (Full
  // raw + reveal-on-cursor), not a per-mode hard lock.
  // The STAMPED engine wins (review repair, 2026-08-08): the preview beside this
  // editor already follows the scenario's declaration, so the chips/decorations
  // here must parse the same dialect — otherwise the editor decorates syntax the
  // preview renders literally. Browser picker only for unstamped scenarios.
  const engine = $derived(engineForScenario(scenario, $settings.markupParser));
  const caps = $derived(capabilitiesFor(engine));
  const chipsOn = $derived($settings.editorChips);
  const chipExtension = $derived(
    chipsOn
      ? logicChips({
          engine,
          onChipClick: handleChipClick,
          clickGesture: $settings.chipClickGesture,
          resolveChoice,
          onChoiceClick: handleChoiceClick,
          resolveInput,
          onInputClick: handleInputClick,
          onStageClick: revealStageForEditing,
        })
      : []
  );

  // ── Guarded paths (Design C, slice 3b) — the `[label](choice:id)` marker ──
  // The marker is INERT in the source: it carries only an output id. Target +
  // guard live ONLY on the edge, so the chip face is resolved LIVE from the
  // scenario here (never written back into markup). A dangling id → null →
  // the chip's broken state. Called during each decoration build; reads the
  // reactive scenario/nodeId at call time.
  function resolveChoice(id: string): ChoiceResolution | null {
    if (!scenario) return null;
    const { output, edge } = getChoice(scenario, nodeId, id);
    if (!output) return null; // dangling: no output for this id on this node
    const target = edge ? (scenario.nodes.find((n) => n.id === edge.target) ?? null) : null;
    const logic = edge?.data?.logic;
    return {
      targetTitle: target ? target.data.title || 'Untitled' : null,
      guarded: !!(logic?.visibility?.condition || logic?.guard),
    };
  }

  // The video-stage marker was clicked (owner, 2026-08-17). Reaching the stage
  // from the marker that PLACES it beats hunting for the right tab.
  //
  // Rung: AUTHORING. You follow this to edit the stage — draw a region, move a
  // vertex — so landing on Clean would hand you the one rung with no tools.
  //
  // The reveal itself reuses the existing hidden-target machinery rather than
  // reaching into layout: `requestPreviewReveal(..., 'navigation')` is already
  // what a lens click uses to stop landing on a surface nobody can see, and both
  // topologies already honour it. So this works whether the Preview is a rail
  // tab or the centre stage, without knowing which it is.
  function revealStageForEditing(): void {
    previewStage.set('authoring');
    requestPreviewReveal('video:stage', 'navigation');
  }

  // A choice chip was clicked. A wired marker routes to the SAME right-panel
  // inspector a choice-row click opens (selectChoice → { kind:'choice' }); a
  // dangling marker has no output to inspect, so we reveal its raw source for
  // hand-editing (park the caret inside), mirroring the unparseable-chip path.
  function handleChoiceClick(click: ChoiceClick) {
    if (click.broken) {
      editor?.setCursor(Math.min(click.from + 1, click.to));
      return;
    }
    selectChoice(click.id);
  }

  // ── Input placement marker `[label](input:id)` — the sibling of the choice
  // marker (markup-first constructs §7). The marker RELOCATES where an
  // inspector-authored input renders; it carries only the input output's id.
  // The chip face resolves LIVE from the node's input outputs (label + kind),
  // never written back into markup. A dangling id → null → the broken chip.
  function resolveInput(id: string): InputResolution | null {
    const out = (node?.data.outputs ?? []).find((o) => o.id === id);
    if (!out || !isInputOutput(out)) return null; // dangling or not an input
    return { label: out.label ?? null, kind: out.type ?? null };
  }

  // An input chip was clicked. Inputs are now authored in the rail's Paths lens
  // (dd L3), but a dedicated input-definition takeover is deferred to slice 3 —
  // so, wired or broken, we still reveal the raw marker for hand-editing (park
  // the caret inside), matching the broken-choice / unparseable-chip reveal-raw
  // path. Slice 3 replaces this with the input-chip → definition takeover.
  function handleInputClick(click: InputClick) {
    editor?.setCursor(Math.min(click.from + 1, click.to));
  }

  // ── R2.5: inline markdown LIVE PREVIEW (Lab, default OFF) ─────────────────
  // Renders headings / emphasis / callouts in place so an inserted construct
  // reads as the thing it becomes, not raw code (Obsidian Live Preview). Pure
  // decoration over the same source — reveal-raw-on-cursor, doc byte-identical.
  // Composes WITH chips (both extensions active when both flags are on) and,
  // like chips, follows the global preference in every Mode — Custom included.
  const livePreviewOn = $derived($settings.livePreview);
  // The Scenario id scopes remembered consent for REMOTE image thumbnails, the
  // same (scenario, host) scope the remote-video gate uses. Without it the gate
  // fails closed and a web image simply never loads.
  const previewExtension = $derived(
    livePreviewOn ? markdownPreview({ engine, scenarioId: scenario?.id ?? null }) : []
  );

  // A chip was clicked: parseable → open the right-panel builder PRE-FILLED in
  // edit mode; anything the thin builder can't hold → reveal the raw token for
  // hand-editing (honest fallback, no crash).
  /** Put the cursor inside the token, which is what reveals it raw. */
  function revealRaw(click: ChipClick) {
    editor?.setCursor(Math.min(click.from + 2, click.to));
  }

  function handleChipClick(click: ChipClick) {
    // An explicit ask for raw is honoured as-is; there is nothing to fail at.
    // No intent = the classic reading, which is also the default setting.
    if (click.intent === 'raw') {
      revealRaw(click);
      return;
    }
    const doc = editor?.getValue() ?? '';
    const edit = chipEditFor(doc, click, engine);
    // A chip the builder cannot represent still falls back to raw — that path
    // predates the Lab axis and is the honest answer either way.
    if (!edit) {
      revealRaw(click);
      return;
    }
    onselect?.({ kind: 'logic-block', cfg: { kind: edit.kind, edit } });
  }

  // The builder saved an EDIT of an existing chip — rewrite the token's span in
  // place. planLogicBlockEdit re-verifies the token against the LIVE doc and
  // re-derives the if-pair, so a stale span aborts with no change (never a
  // blind rewrite); inner content stays intact. Used by AiryEditor.
  export function applyLogicEdit(edit: LogicBlockEdit, save: LogicBlockSave) {
    const doc = editor?.getValue() ?? '';
    const changes = planLogicBlockEdit(doc, edit, save, caps);
    if (changes && changes.length) editor?.applyChanges(changes);
  }
  let commitTimer: ReturnType<typeof setTimeout> | undefined;
  // Pending debounced commit, exposed for the flush seam (review repair,
  // 2026-08-10): store-reading actions (Duplicate, Add-path) flush BEFORE
  // acting, and unmount flushes so a canvas transition can't strand — or a
  // surviving timer later clobber — the last keystrokes.
  let pendingCommit: { id: string; value: string } | null = null;
  function commitPendingNow() {
    clearTimeout(commitTimer);
    commitTimer = undefined;
    const p = pendingCommit;
    pendingCommit = null;
    if (!p) return;
    const committed = get(currentScenario)?.nodes.find((n) => n.id === p.id)?.data.content ?? '';
    if (p.value !== committed) updateNodeProse(p.id, p.value);
  }
  $effect(() => registerProseFlush(commitPendingNow));
  onDestroy(commitPendingNow);
  function onContentChange(value: string, isSearchReplace = false) {
    const id = nodeId; // bind the target so a debounce can't land on the wrong Scene

    if (isSearchReplace) {
      // Preserve any preceding typing as its own undo step, then record this
      // entire CodeMirror replacement immediately as one source edit.
      commitPendingNow();
      updateNodeProse(id, value);
      return;
    }

    // CRDT mode (dd-2026-07-13-concurrent-editing.md): commit EVERY change
    // immediately, no debounce. The store must never lag behind the live
    // CodeMirror view here — if it did, a remote collaborator's merged edit
    // arriving mid-typing would overwrite `currentScenario` with a version
    // that doesn't yet include this device's own not-yet-committed
    // keystrokes, and the editor's external-value-sync effect would then
    // dispatch a "diff" that visually ERASES those keystrokes from the view
    // — the exact LWW-style clobber this feature exists to prevent, just
    // relocated to the CodeMirror layer. `textCrdt.applyLocalProseEdit`
    // already no-ops on an identical value, so this can't loop or spam
    // redundant broadcasts.
    if (get(settings).collabTextCrdt) {
      clearTimeout(commitTimer);
      commitTimer = undefined;
      pendingCommit = null;
      updateNodeProse(id, value);
      return;
    }

    clearTimeout(commitTimer);
    pendingCommit = { id, value };
    commitTimer = setTimeout(() => {
      // Echo guard: a store-driven content write (add-path-and-place, place, chip
      // edit) updates node.data.content, which re-syncs the editor's value→doc and
      // fires this onchange. Committing again would record a redundant, no-op
      // node:update AFTER the transaction — breaking the single-undo promise. If
      // the incoming value already equals the committed content, there's nothing
      // new to record. (Same guard commitPendingNow applies on flush.)
      pendingCommit = null;
      const committed = get(currentScenario)?.nodes.find((n) => n.id === id)?.data.content ?? '';
      if (value === committed) return;
      updateNodeProse(id, value);
    }, 400);
  }
  const placeholder = $derived(
    node && rendersAsSlides(node)
      ? 'Start writing your slides here: begin a new slide with three dashes (---) on their own line…'
      : 'Start writing this scene here…'
  );
</script>

<div class="mx-auto flex max-w-[680px] flex-col gap-9 px-4 py-8 sm:px-8">
  {#if node}
    <!-- ── MARKUP, the one source surface (blended into the page, no box) ──── -->
    <section class="flex flex-col gap-2">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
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
            class="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-fg-faint cursor-pointer rounded underline-offset-4 transition-colors hover:text-fg hover:underline focus-visible:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
            title="Switch between the source and the player preview">Markup</button
          >
        {:else}
          <span class="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-fg-faint"
            >Markup</span
          >
        {/if}
        {#if canSwitch && placement === 'surface-header'}
          <EditPreviewSwitch
            view={centerView ?? 'edit'}
            onchange={(v) => onCenterView?.(v)}
            compact
          />
        {/if}
        <!-- ⚡ shortcut → the Rules lens, landed on its Scene-rules section. NOT a
             selection: it opens no transient tab (the merge, 2026-08-08). -->
        <button
          type="button"
          onclick={() => onscenerules?.()}
          class="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-fg-faint transition-colors hover:bg-surface-2/60 hover:text-fg-muted"
          title="WHEN / DO: what happens when you arrive and leave this Scene"
        >
          <svg
            class="h-3.5 w-3.5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M13 3L5 13h6l-1 8 8-10h-6l1-8z"
            />
          </svg>
          Scene rules
        </button>
        <!-- Collapsed ⇄ Full raw — flips the WHOLE scene between logic-block
             chips and plain raw source (distinct from a single chip's raw
             reveal). Persisted per user, and shown in EVERY Mode (Custom
             included): Full raw is the raw floor a Custom author reaches for. -->
        <div
          class="ml-auto grid grid-flow-col gap-0.5 rounded-lg bg-inset p-0.5"
          role="group"
          aria-label="Markup view"
          title="Flips the whole scene between collapsed logic-block chips and full raw source"
        >
          <button
            type="button"
            aria-pressed={chipsOn}
            onclick={() => updateSetting('editorChips', true)}
            class="rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors {chipsOn
              ? 'bg-surface text-fg shadow-sm ring-1 ring-border'
              : 'text-fg-faint hover:text-fg-muted'}">Collapsed</button
          >
          <button
            type="button"
            aria-pressed={!chipsOn}
            onclick={() => updateSetting('editorChips', false)}
            class="rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors {!chipsOn
              ? 'bg-surface text-fg shadow-sm ring-1 ring-border'
              : 'text-fg-faint hover:text-fg-muted'}">Full raw</button
          >
        </div>
      </div>
      <!-- the formatting strip + the markup, sitting on the surface (one hairline
           under the strip, no framing well) -->
      <div class="flex flex-col">
        <div class="sticky top-0 z-20 border-b border-border bg-surface pb-1.5 pt-1">
          <MarkupToolbar
            {node}
            oninsert={(t) => editor?.insert(t)}
            onbuilder={openLogicBuilder}
            onplacechoice={placeChoiceFromToolbar}
            onplaceinput={placeInputFromToolbar}
            onaddmultiplechoice={addMultipleChoicePlaced}
            onaddcapture={addCapturePlaced}
          />
        </div>
        <div class="min-h-[14rem]" data-tour="scene-editor" data-testid="scene-prose-editor">
          <CodeMirrorEditor
            bind:this={editor}
            value={node.data.content ?? ''}
            onchange={onContentChange}
            sceneSearch
            {placeholder}
            transparent
            sceneLinks
            prose={chipsOn || livePreviewOn}
            extensions={[chipExtension, previewExtension]}
          />
        </div>
        <!-- Progressive-disclosure hint (owner 2026-07-03): in Full raw — the raw
             floor — logic-block chips are hidden, so an author who expected them
             (or turned on live preview and "saw nothing") reads it as broken. A
             single quiet, token-styled line says WHY, and how to get them back. -->
        {#if !chipsOn}
          <p class="mt-1.5 text-[11px] leading-snug text-fg-faint">
            Full raw: the raw floor. Logic-block chips{livePreviewOn ? '' : ' and live preview'} are hidden
            here; switch to <span class="font-medium text-fg-muted">Collapsed</span> to see them.
          </p>
        {/if}
      </div>

      <!-- ── UNPLACED CHOICES, what the reader meets after the prose ───────── -->
      <!-- A preview, not the control: these wear the reader's button material so
           the author can see what the choice will look like, but they never
           navigate. Clicking one opens that choice's Inspector — the same place
           its inline chip and its Paths-lens row lead. -->
      {#if previewChoices.length > 0}
        <section class="flex flex-col gap-2" data-testid="unplaced-choice-preview">
          <div class="flex items-baseline gap-2">
            <span class="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-fg-faint"
              >Choices</span
            >
            <span class="text-[11px] text-fg-faint"
              >render here, after the markup: place one in the prose to move it</span
            >
          </div>
          <div class="flex flex-col gap-2">
            {#each previewChoices as choice (choice.id)}
              {@const resolved = resolveChoice(choice.id)}
              <button
                type="button"
                onclick={() => selectChoice(choice.id)}
                data-preview-choice-id={choice.id}
                title="Choice: {choice.label || 'Choice'}{resolved?.targetTitle
                  ? ` → ${resolved.targetTitle}`
                  : ' (not connected)'}. Click to open this choice's settings"
                aria-label="Choice: {choice.label || 'Choice'}. Open this choice's settings"
                class="flex w-full min-h-[44px] items-center gap-2 rounded-lg border border-border-strong bg-surface px-4 py-3 text-left shadow-sm transition-colors hover:border-accent hover:bg-accent/5"
              >
                <span class="text-[14px] font-medium text-fg">{choice.label || 'Choice'}</span>
                {#if resolved?.targetTitle}
                  <span class="text-[11.5px] text-fg-faint">&rarr; {resolved.targetTitle}</span>
                {:else}
                  <span class="text-[11.5px] text-fg-faint">not connected</span>
                {/if}
                {#if resolved?.guarded}
                  <span class="text-[11.5px] text-fg-faint" title="Guarded path">&#9151;</span>
                {/if}
              </button>
            {/each}
          </div>
        </section>
      {/if}

      <!-- ── PASTE-ADOPTION, quiet banner → the one adoption panel ─────────── -->
      {#if hasFindings(report)}
        {#if !showAdopt}
          <button
            type="button"
            onclick={() => (showAdopt = true)}
            class="flex items-center gap-2 self-start rounded-lg border border-warning/40 bg-warning/[0.07] px-3 py-1.5 text-[12.5px] font-medium text-fg-muted transition hover:bg-warning/[0.12]"
          >
            <svg
              class="h-4 w-4 flex-none text-warning"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"
              />
            </svg>
            {#if findingCount > 0}
              {findingCount} reference{findingCount === 1 ? '' : 's'} need wiring: Review
            {:else if report.malformedTags.length > 0}
              {report.malformedTags.length} malformed tag{report.malformedTags.length === 1
                ? ''
                : 's'} hide this Scene: Review
            {:else}
              Unresolved tags: Review
            {/if}
          </button>
        {:else}
          <AdoptionPanel
            {nodeId}
            {report}
            onclose={() => (showAdopt = false)}
            onjump={(from, to) => editor?.flashRange(from, to)}
          />
        {/if}
      {/if}
    </section>
  {:else}
    <p class="text-[13px] leading-relaxed text-fg-faint">This Scene could not be found.</p>
  {/if}
</div>
