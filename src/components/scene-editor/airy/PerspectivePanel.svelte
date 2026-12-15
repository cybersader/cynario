<script lang="ts">
  import { uuid } from '@/lib/uuid';
  // Airy Scene-editor core — SLICE 4, the Inspect body: the Rules / Reads
  // LENSES embossed from the Scene source (the model: reads/rules rise out of the
  // one markup source — they are views, not sibling layers you author). The strip
  // is promoted to the LENSES registry (`sceneLenses.ts`, dd-2026-07-07, L1);
  // `activeLens` is its single source of truth.
  //   • Rules (was Logic) — the editable WHEN / IF / DO rules, airy. REUSES
  //                ConditionBuilder (the IF guard) + ActionsEditor (the DO → the
  //                Memory effect group). The Memory, Content, Context effect
  //                grammar is shown ONCE (colour = meaning), not boxed per rule.
  //   • Reads (was Bindings) — the read-only {{ }} reads the markup makes into state.
  // Reads/writes the live Scene source through scenarioStore (mode-agnostic — the
  // lenses never need a per-mode translation layer).
  import { currentScenario, updateNodeData, updateEdge } from '@/stores/scenarioStore';
  import {
    getChoice,
    getNodeOutputs,
    getEnterRules,
    getExitRules,
    getEdgeRules,
    type ScenarioNode,
    type LogicRule,
  } from '@/types/scenario';
  import type { LogicNode, Action } from '@/lib/logic/types';
  import ConditionBuilder from '@/components/ConditionBuilder.svelte';
  import ActionsEditor from '@/components/ActionsEditor.svelte';
  import { settings } from '@/stores/settingsStore';
  import { engineForScenario } from '@/lib/markup/parser';
  import { scanTokens, classifyToken } from './logicChips';
  import { choiceMarkerOccurrences } from '@/lib/markup/choiceMarkers';
  import { capabilitiesFor } from './markupCapabilities';
  import { FAMILY, type SceneSelection } from '../shared';
  import { isInputOutput } from '../inputsLogic';
  import { resolveLenses, requestedLens, type LensId } from './sceneLenses';
  import { getMode, inferSceneMode } from './modes';
  import { regionsFor } from '@/lib/video/videoScene';
  import { imageRegionsFor } from '@/lib/image/imageScene';
  import PathsLens from './PathsLens.svelte';
  import CaptureRules from './CaptureRules.svelte';
  import TargetPicker from './TargetPicker.svelte';
  import RegionsLens from './RegionsLens.svelte';
  import ImageRegionsLens from './ImageRegionsLens.svelte';
  import FacilitationLens from './FacilitationLens.svelte';
  import EndingLens from './EndingLens.svelte';
  import StyleLens from './StyleLens.svelte';
  import InlineLogicBlockBuilder from './InlineLogicBlockBuilder.svelte';
  import ComputedEditor from './ComputedEditor.svelte';
  import type { LogicBlockSave } from './logicChips';

  // No `mode` prop: the perspectives read the Scene source directly, so they are
  // mode-agnostic — a new Mode never needs a per-mode translation layer here.
  // `selection` (P1) opens a TRANSIENT editor tab (dd-2026-07-07 §4, revised): a
  // choice/scene → the scoped WHEN/IF/DO editor, a logic-block → the inline
  // builder, a computed → the definition editor. The base lenses stay visible
  // and clickable throughout; the editor rides as ONE extra tab at the right.
  // `onselect` lets the Paths lens open a choice-definition editor; the editor
  // callbacks (`oninsert`/`onapply`/`onnavigate`/`onclear`) are threaded through
  // from the host so the builder/computed editors live inside this one strip.
  let {
    node,
    selection = null,
    onselect,
    oninsert,
    onapply,
    onnavigate,
    onclear,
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
    selection?: SceneSelection;
    /** Restored workspace lens for this Scene; unavailable Mode lenses fail to its default. */
    initialLens?: LensId | null;
    /** Write-through hook fed by this panel's existing active-lens state. */
    onlenschange?: (_lens: LensId) => void;
    onselect?: (_sel: SceneSelection) => void;
    /** R1: a logic-block builder's emitted snippet → the markup caret. */
    oninsert?: (_snippet: string) => void;
    /** R2: a chip-click EDIT was saved — the host rewrites the token's span. */
    onapply?: (_save: LogicBlockSave) => void;
    /** R3: a References row was clicked — the host switches Scenes. */
    onnavigate?: (_sceneId: string) => void;
    /** × / save / cancel on the transient editor tab — clears the selection. */
    onclear?: () => void;
    /**
     * "Show me where this is clickable" — the WHEN row's quoted label was
     * clicked. The host reveals + flashes the choice's `[…](choice:id)`
     * placement(s) in the markup (cycling repeats) and returns the placement
     * result so this panel can show a transient hint.
     */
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

  let scenario = $derived($currentScenario);
  let variables = $derived(scenario?.variables ?? []);
  let computed = $derived(scenario?.computed ?? []);
  // The ACTIVE markup engine drives engine-aware binding detection (see below).
  // Stamped engine wins (review repair, 2026-08-08) — chips/reference detection
  // must parse the dialect the scenario declares, not the browser's.
  let engine = $derived(engineForScenario(scenario, $settings.markupParser));
  // The engine capabilities the inline logic-block builder needs to emit
  // engine-correct source (the builder now lives inside this panel).
  let caps = $derived(capabilitiesFor(engine));
  let allChoices = $derived(getNodeOutputs(node));

  // ── "Show me where this is clickable" (dd-2026-07-08) ───────────────────────
  // The WHEN row quotes the output label ("Continue →"). That quote is a "show
  // me" affordance: clicking it asks the host to reveal + flash the choice's
  // `[…](choice:id)` placement in the markup (cycling through multiple), and we
  // surface a transient hint on the row — "1 of 2" when it cycles, or, when the
  // choice isn't placed at all, a quiet note that it renders as a button below.
  let showHint = $state<{ id: string; text: string } | null>(null);
  let hintTimer: ReturnType<typeof setTimeout> | undefined;
  function showWhere(outputId: string) {
    const res = onshowmarker?.(outputId) ?? { placed: false, count: 0, index: 0 };
    clearTimeout(hintTimer);
    if (!res.placed) {
      showHint = { id: outputId, text: 'renders as a button below the content' };
    } else if (res.count > 1) {
      showHint = { id: outputId, text: `${res.index} of ${res.count}` };
    } else {
      showHint = null; // one placement: the flash alone says it
    }
    if (showHint) hintTimer = setTimeout(() => (showHint = null), 2400);
  }

  // The label the FIRST placement bakes into the markup, when it differs from
  // the output's own label — surfaced honestly as a secondary line (no
  // auto-mirroring; that reconcile is the bigger deferred item). Escaped by
  // Svelte on render; truncated so a long baked label can't blow out the row.
  function placedLabelMismatch(outputId: string, label: string | undefined): string | null {
    const occ = choiceMarkerOccurrences(node.data.content ?? '', outputId);
    if (occ.length === 0) return null;
    const baked = occ[0].label;
    if (baked.trim() === (label ?? '').trim()) return null;
    return baked.length > 40 ? `${baked.slice(0, 40)}…` : baked;
  }

  // ── the TRANSIENT editor tab (dd-2026-07-07 §4, revised 2026-07-08) ─────────
  // A selection opens ONE transient tab at the right of the base lenses — a
  // VSCode-style preview tab — rather than hijacking the whole work pane. The
  // base lens tabs stay visible + clickable throughout. `showEditor` = the
  // transient tab is the ACTIVE view (the editor body shows); a base-lens click
  // sets it false WITHOUT clearing the selection, so switching back to the
  // transient tab resumes the editor. Thrice-confirmed owner feedback: a
  // context switch that replaces the panel "creates confusion if you're not used
  // to the tooling — we need to be intentional."
  let showEditor = $state(false);
  $effect(() => {
    // a new selection focuses its transient tab; clearing returns to the lens.
    // Only `selection` is tracked — clicking a base lens (showEditor=false) does
    // not re-run this, so the transient tab persists until × / save / cancel.
    // A NEW selection REPLACES the current transient tab silently (v1): no dirty
    // signal is cleanly exposed by the builder/ComputedEditor to guard on.
    showEditor = selection !== null;
  });

  // Scope the rule editor ONLY while the transient tab is active. When a base
  // lens is showing (showEditor=false), the Rules/Reads lenses stay Scene-wide.
  //   choice  → only that choice's rule       (Scene rules hidden)
  //   scene   → only the Scene-lifecycle rules (choice rules hidden)
  //   null / base-lens → everything (un-scoped)
  let editorSel = $derived(showEditor ? selection : null);
  let scopedChoice = $derived(editorSel?.kind === 'choice');
  let scopedScene = $derived(editorSel?.kind === 'scene');
  let choices = $derived(
    editorSel?.kind === 'choice'
      ? allChoices.filter((o) => o.id === editorSel.outputId)
      : editorSel?.kind === 'scene'
        ? []
        : // unscoped choice-RULES list = routing choices only; captures author
          // their behaviour in the Captures section below (dd-2026-07-10 split),
          // so they must NOT also appear as bogus "WHEN you click …" choice rules.
          allChoices.filter((o) => !isInputOutput(o))
  );
  let showSceneRules = $derived(editorSel?.kind !== 'choice');
  // Captures (player-input outputs) author their behaviour here as capture-EFFECTS
  // (dd-2026-07-10 split). Scene-wide config → shown only in the UNSCOPED base
  // Rules lens, never inside a choice/scene transient editor tab.
  let captureUnscoped = $derived(!scopedChoice && !scopedScene);

  // The active lens — the ONE source of truth for the strip (promoted from the
  // former internal `perspective` state; now typed by the LENSES registry so the
  // strip and this state can never drift). 'paths' = the routing lens (L2),
  // 'rules' = the old Logic view, 'reads' = the old Bindings view. Paths is the
  // rest-mode landing lens (dd-2026-07-07, L2; per-Mode defaultLens is L4).
  let activeLens = $state<LensId>('paths');

  // The strip = the universal base lenses PLUS any the active Mode CONTRIBUTES
  // (dd-2026-07-07 §4). The Mode is read straight off the node (`sceneMode`, else
  // inferred) — no new prop threading, the panel already has `node`. Video Mode
  // contributes 'regions'; other Modes contribute nothing, so the strip is the
  // base three (gating: a contributed lens shows ONLY where its Mode names it).
  let mode = $derived(node.data.sceneMode ?? inferSceneMode(node));
  let stripLenses = $derived(resolveLenses(getMode(mode).lenses ?? []));

  // L4 (dd-2026-07-07 §4): LAND on the Mode's default lens when a Scene opens.
  // Seeded ONCE per Scene (tracked by node id, mirroring AiryEditor's per-node
  // selection reset) so a manual lens switch within the same Scene is never
  // yanked back. Fails safe to the first strip lens if the Mode's default isn't
  // in its strip. Decision/Quiz → 'paths', Slides/Custom → 'rules', Video →
  // 'regions'; a Mode with no default keeps the strip's first lens.
  let landedNodeId: string | undefined;
  $effect(() => {
    if (node.id === landedNodeId) return;
    landedNodeId = node.id;
    const restored = initialLens;
    const def = getMode(mode).defaultLens;
    activeLens = stripLenses.some((lens) => lens.id === restored)
      ? restored!
      : def && stripLenses.some((lens) => lens.id === def)
        ? def
        : (stripLenses[0]?.id ?? 'paths');
  });

  // The base lenses stay UNIVERSALLY visible — the transient editor tab rides at
  // the right, never replacing them (dd-2026-07-07 §4, revised). Resolve the
  // active base lens against the strip so leaving Video Mode (drops 'regions')
  // never renders a homeless lens.
  let effectiveLens = $derived<LensId>(
    stripLenses.some((l) => l.id === activeLens) ? activeLens : (stripLenses[0]?.id ?? 'rules')
  );

  // Subscribe to the panel's existing active-lens state and write through every
  // visible change. The landing effect runs first for each Scene, so restoration
  // (or its safe Mode fallback) is what gets reported rather than the initializer.
  $effect(() => {
    if (node.id !== landedNodeId) return;
    onlenschange?.(effectiveLens);
  });

  // The BODY lens: while the transient tab is active for a choice/scene the body
  // is the scoped Rules editor; otherwise it's whichever base lens is active.
  let bodyLens = $derived<LensId>(
    showEditor && (scopedChoice || scopedScene) ? 'rules' : effectiveLens
  );

  // Switch to a base lens WITHOUT closing the transient tab (its editor state
  // survives — switching back resumes it; only × / save / cancel closes it).
  function selectBaseLens(id: LensId) {
    activeLens = id;
    showEditor = false;
  }

  // The transient tab's label + kind glyph — names WHAT is being edited so the
  // editor is findable at a glance. "Logic" is RETIRED vocabulary (owner,
  // 2026-08-08): the strip says Paths, Rules, Reads, Ending, so the tab that
  // edits a choice's WHEN/IF/DO says "Rules — …" too. Computed shows ∑, a
  // logic-block shows the block verb (the markup CONSTRUCT keeps its own name).
  // The scene case is no longer reachable from the UI — the ⚡ shortcut now
  // activates the Rules lens instead — but the scoping branch is retained.
  let transientLabel = $derived.by(() => {
    const s = selection;
    if (!s) return '';
    if (s.kind === 'scene') return 'Scene rules';
    if (s.kind === 'choice') {
      const o = allChoices.find((x) => x.id === s.outputId);
      return o?.label?.trim() ? `Rules: “${o.label.trim()}”` : 'Rules: this choice';
    }
    if (s.kind === 'computed') return s.id ? `${s.id}` : 'New value';
    return s.cfg.edit ? 'Edit logic block' : 'Insert logic block';
  });
  let transientGlyph = $derived(selection?.kind === 'computed' ? '∑' : '⚡');

  // Cross-tree lens activation (sprint 3): the stage's "edit details →" chip sets
  // `requestedLens`; so does the markup column's ⚡ "Scene rules" shortcut (the
  // 2026-08-08 merge — ONE bridge, not a second channel). Honour it once the
  // requested lens is in this Mode's strip, dropping the editor view so the lens
  // actually surfaces, then clear so it fires once. (Setting activeLens keeps
  // the transient tab available.)
  //
  // A REQUEST also lands the reader on the lens's entry point, when it has one —
  // a tab CLICK deliberately does not, so ordinary navigation stays calm. Only
  // 'rules' registers one today: the Scene-rules heading, so the ⚡ shortcut goes
  // where it promises even when choice rules sit above it. Focus moves with the
  // scroll so keyboard/AT users are told where they landed instead of being
  // scrolled silently.
  let sceneRulesHeadingEl = $state<HTMLElement | undefined>();
  let pendingSceneRulesFocus = $state(false);
  const sceneRulesHeadingId = `airy-scene-rules-${uuid()}`;
  $effect(() => {
    const req = $requestedLens;
    if (req && stripLenses.some((l) => l.id === req)) {
      activeLens = req;
      showEditor = false;
      if (req === 'rules') pendingSceneRulesFocus = true;
      requestedLens.set(null);
    }
  });
  $effect(() => {
    if (!pendingSceneRulesFocus) return;
    const el = sceneRulesHeadingEl;
    if (!el) return; // the lens body has not rendered the section yet — retry on bind
    pendingSceneRulesFocus = false;
    // `?.` — jsdom does not implement scrollIntoView; the focus below is the part
    // that must never be skipped.
    el.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    el.focus({ preventScroll: true });
  });

  // Per-lens strip presentation, keyed off the registry order: the family dot +
  // the live count badge. Kept beside the registry (which is pure data) rather
  // than inside it — the count is derived from THIS Scene, the dot is a family
  // colour, neither belongs in the shared LensEntry shape. (`bindings` is a
  // derived declared below; `lensCount` only runs at render time, so the
  // forward reference is safe.)
  const lensDot: Record<LensId, string> = {
    paths: FAMILY.context.dot,
    rules: FAMILY.memory.dot,
    reads: FAMILY.content.dot,
    facilitation: FAMILY.memory.dot,
    ending: FAMILY.context.dot,
    style: FAMILY.content.dot,
    regions: FAMILY.content.dot,
  };
  // Paths counts the routing choices (non-input outputs); Reads counts the
  // detected bindings; Regions counts this Scene's placed regions; Rules counts
  // the inspected/available choices.
  let routeCount = $derived(allChoices.filter((o) => !isInputOutput(o)).length);
  let regionCount = $derived(mode === 'image' ? imageRegionsFor(node).size : regionsFor(node).size);
  function lensCount(id: LensId): number {
    if (id === 'paths') return routeCount;
    if (id === 'reads') return bindings.length;
    if (id === 'facilitation') {
      return [node.data.perspectiveContext, node.data.presenterNotes, node.data.aiGuidance].filter(
        (value) => typeof value === 'string' && value.trim().length > 0
      ).length;
    }
    if (id === 'regions') return regionCount;
    // Ending is a single state, not a collection — a count would read as "0
    // endings" on the very Scene that IS one.
    if (id === 'ending' || id === 'style') return 0;
    return allChoices.length;
  }

  // ── Logic projection over the live Scene source (no schema change) ──────────
  function edgeFor(outputId: string) {
    return scenario ? (getChoice(scenario, node.id, outputId).edge ?? null) : null;
  }
  function targetTitle(targetId: string | undefined): string {
    if (!targetId) return 'a Scene';
    return scenario?.nodes.find((n) => n.id === targetId)?.data.title || 'a Scene';
  }

  // "Goes to" — the choice-scoped editor's destination VIEW + shortcut. Doctrine
  // (2026-07-04 go-to sitting): routing NEVER lives in logic; the destination
  // belongs to the EDGE. This row DISPLAYS the edge target as a tap-to-retarget
  // affordance (the destination text itself opens the SAME TargetPicker the Paths
  // lens uses, mirroring that row exactly) — so re-targeting flows through the
  // identical addEdge mutation, no new routing logic here.
  // Keyed by outputId so it opens under the one scoped choice only.
  let goesToPicker = $state<string | null>(null);

  // IF — the guard on the choice's edge (ConditionBuilder round-trips it).
  function guardOf(outputId: string): LogicNode | undefined {
    return edgeFor(outputId)?.data?.logic?.guard as LogicNode | undefined;
  }
  function setGuard(outputId: string, next: LogicNode | undefined) {
    const edge = edgeFor(outputId);
    if (!edge) return;
    const logic = { ...(edge.data?.logic ?? {}) };
    if (next === undefined) delete logic.guard;
    else logic.guard = next;
    // updateEdge, NOT addEdge — addEdge dedups on source+target+handle, so
    // "re-adding" the existing edge with new data is a silent no-op.
    updateEdge(edge.id, { data: { ...(edge.data ?? {}), logic } });
  }

  // ── Choice effect rules — COMPOSE: a stack of IF/DO rules that run when this
  // choice is taken (the edge's `rules[]`; supersedes the legacy single
  // `onChoice`). Mirrors the Scene-rule stack above (getEnterRules/getExitRules
  // → getEdgeRules; extraIds/ifOpenIds → the pair below) but scoped to the
  // EDGE, not the node: several choices' edges can be on screen at once when
  // unscoped, so session-draft state is keyed by EDGE ID. Edge ids are
  // globally unique (uuid() at creation), so — unlike the
  // node-keyed 4a state, which needs an explicit reset field because rule ids
  // repeat across nodes — a plain `Record<edgeId, …>` already isolates one
  // choice's drafts from another's, and a stale entry from a since-abandoned
  // edge is simply never looked up again. Empty is never persisted.
  let extraEffectIds = $state<Record<string, string[]>>({});
  function extraEffectsFor(edgeId: string): string[] {
    return extraEffectIds[edgeId] ?? [];
  }
  function addExtraEffect(edgeId: string, id: string) {
    const cur = extraEffectsFor(edgeId);
    if (cur.includes(id)) return;
    extraEffectIds = { ...extraEffectIds, [edgeId]: [...cur, id] };
  }
  function removeExtraEffect(edgeId: string, id: string) {
    extraEffectIds = {
      ...extraEffectIds,
      [edgeId]: extraEffectsFor(edgeId).filter((x) => x !== id),
    };
  }

  // The effective per-edge view: persisted rules, then any session-only draft
  // ids not already present (dedup by id) — same shape as the Scene stack's
  // `rulesFor`.
  function effectRules(outputId: string): LogicRule[] {
    const edge = edgeFor(outputId);
    if (!edge) return [];
    const persisted = getEdgeRules(edge.data?.logic);
    const extra = extraEffectsFor(edge.id)
      .filter((id) => !persisted.some((r) => r.id === id))
      .map((id) => ({ id }) as LogicRule);
    return [...persisted, ...extra];
  }

  // "+ Add rule" — reveal a fresh, empty effect-rule slot. Nothing persisted yet.
  function addEffectRule(outputId: string) {
    const edge = edgeFor(outputId);
    if (!edge) return;
    addExtraEffect(edge.id, uuid());
  }

  // Per-rule "+ If" reveal, keyed (edge id → rule ids) rather than flat: the
  // coerced-legacy rule id ('choice-legacy') is a FIXED string shared by every
  // legacy-onChoice edge, so a flat id list would cross-talk between choices.
  let effectIfOpenIds = $state<Record<string, string[]>>({});
  function effectIfOpenFor(edgeId: string): string[] {
    return effectIfOpenIds[edgeId] ?? [];
  }
  function effectIfVisible(edgeId: string, rule: LogicRule): boolean {
    return rule.if !== undefined || effectIfOpenFor(edgeId).includes(rule.id);
  }
  function openEffectIf(edgeId: string, ruleId: string) {
    const ids = effectIfOpenFor(edgeId);
    if (ids.includes(ruleId)) return;
    effectIfOpenIds = { ...effectIfOpenIds, [edgeId]: [...ids, ruleId] };
  }

  // Rebuild + persist an edge's effect-rule list. Empty rules (no `if`, no
  // `do`) are dropped from what's SAVED; the list becomes the single source of
  // truth, so the legacy `onChoice` is migrated away on every edit.
  function persistEffectRules(outputId: string, rules: LogicRule[]) {
    const edge = edgeFor(outputId);
    if (!edge) return;
    const logic = { ...(edge.data?.logic ?? {}) };
    const kept = rules.filter((r) => r.if !== undefined || (r.do?.length ?? 0) > 0);
    if (kept.length) logic.rules = kept;
    else delete logic.rules;
    delete logic.onChoice;
    updateEdge(edge.id, { data: { ...(edge.data ?? {}), logic } });
  }

  // IF — an effect rule's own guard (gates only that rule's DO, never routing).
  function setEffectRuleGuard(outputId: string, ruleId: string, next: LogicNode | undefined) {
    const edge = edgeFor(outputId);
    if (!edge) return;
    const rules = effectRules(outputId).map((r) => {
      if (r.id !== ruleId) return r;
      if (next === undefined) {
        const { if: _drop, ...rest } = r;
        return rest;
      }
      return { ...r, if: next };
    });
    addExtraEffect(edge.id, ruleId); // stay visible even if this clears it to empty
    persistEffectRules(outputId, rules);
  }

  // DO → Memory for an effect rule.
  function setEffectRuleActions(outputId: string, ruleId: string, actions: Action[]) {
    const edge = edgeFor(outputId);
    if (!edge) return;
    const rules = effectRules(outputId).map((r) => {
      if (r.id !== ruleId) return r;
      if (!actions.length) {
        const { do: _drop, ...rest } = r;
        return rest;
      }
      return { ...r, do: actions };
    });
    addExtraEffect(edge.id, ruleId); // stay visible even if this clears it to empty
    persistEffectRules(outputId, rules);
  }

  // × — explicitly drop one effect rule from the stack.
  function removeEffectRule(outputId: string, ruleId: string) {
    const edge = edgeFor(outputId);
    if (!edge) return;
    const rules = effectRules(outputId).filter((r) => r.id !== ruleId);
    removeExtraEffect(edge.id, ruleId);
    effectIfOpenIds = {
      ...effectIfOpenIds,
      [edge.id]: effectIfOpenFor(edge.id).filter((id) => id !== ruleId),
    };
    persistEffectRules(outputId, rules);
  }

  // The routing guard's own progressive-disclosure open state — separate from
  // any effect rule's IF (see `effectIfOpenIds` above). Keyed by edge id for
  // the same reason.
  let guardOpenIds = $state<string[]>([]);
  function guardVisible(edgeId: string, guard: LogicNode | undefined): boolean {
    return guard !== undefined || guardOpenIds.includes(edgeId);
  }
  function openGuard(edgeId: string) {
    if (guardOpenIds.includes(edgeId)) return;
    guardOpenIds = [...guardOpenIds, edgeId];
  }

  // ── Scene lifecycle rules — COMPOSE: a stack of WHEN/IF/DO rules per trigger ─
  // WHEN you arrive, WHEN you leave, each carrying an ORDERED LIST of
  // independent rules (getEnterRules/getExitRules normalize away the legacy
  // single enterIf+onEnter/exitIf+onExit shape — see src/types/scenario.ts).
  // Declutter: a trigger renders only once it has ≥1 rule (persisted or a
  // just-added session draft); "+ when …" ghosts add the missing ones. Inside
  // a trigger, the IF row is bare per-rule until opened — a "+ If" ghost opens
  // it — and a subtle × removes just that rule. Empty is never persisted: a
  // rule with no `if` and no `do` is dropped from the saved list, but stays
  // VISIBLE via session-only state so a just-added or just-cleared card never
  // vanishes out from under the author.
  const LIFECYCLE = [
    { key: 'enter', when: 'you arrive' },
    { key: 'exit', when: 'you leave' },
  ] as const;
  type TriggerKey = (typeof LIFECYCLE)[number]['key'];

  function persistedRules(key: TriggerKey): LogicRule[] {
    return key === 'enter' ? getEnterRules(node.data.logic) : getExitRules(node.data.logic);
  }

  // Session-only: rule ids visible this session that aren't (yet) backed by a
  // persisted, non-empty rule — keyed to the node so switching Scenes resets
  // it. Read via `rulesFor`, which merges these in after the persisted list.
  let extraIds = $state<{ nodeId: string; enter: string[]; exit: string[] }>({
    nodeId: '',
    enter: [],
    exit: [],
  });
  function extrasFor(key: TriggerKey): string[] {
    return extraIds.nodeId === node.id ? extraIds[key] : [];
  }
  function withExtras(): { nodeId: string; enter: string[]; exit: string[] } {
    return extraIds.nodeId === node.id ? extraIds : { nodeId: node.id, enter: [], exit: [] };
  }
  function addExtra(key: TriggerKey, id: string) {
    const base = withExtras();
    if (base[key].includes(id)) return;
    extraIds = { ...base, [key]: [...base[key], id] };
  }
  function removeExtra(key: TriggerKey, id: string) {
    const base = withExtras();
    extraIds = { ...base, [key]: base[key].filter((x) => x !== id) };
  }

  // The effective per-trigger view: persisted rules, then any session-only
  // draft ids not already present in the persisted list (dedup by id).
  function rulesFor(key: TriggerKey): LogicRule[] {
    const persisted = persistedRules(key);
    const extra = extrasFor(key)
      .filter((id) => !persisted.some((r) => r.id === id))
      .map((id) => ({ id }) as LogicRule);
    return [...persisted, ...extra];
  }
  let visibleTriggers = $derived(LIFECYCLE.filter((t) => rulesFor(t.key).length > 0));
  let missingTriggers = $derived(LIFECYCLE.filter((t) => rulesFor(t.key).length === 0));

  // "+ when you arrive/leave" and "+ Add rule" are the SAME move — reveal a
  // fresh, empty rule slot for that trigger. Nothing is persisted yet.
  function addRule(key: TriggerKey) {
    addExtra(key, uuid());
  }

  // Per-rule "+ If" reveal — session-only, keyed to the rule id (stable across
  // triggers since coerced-legacy ids and uuid() never collide).
  let ifOpenIds = $state<{ nodeId: string; ids: string[] }>({ nodeId: '', ids: [] });
  function openIfIds(): string[] {
    return ifOpenIds.nodeId === node.id ? ifOpenIds.ids : [];
  }
  function ifVisible(rule: LogicRule): boolean {
    return rule.if !== undefined || openIfIds().includes(rule.id);
  }
  function openIf(ruleId: string) {
    const ids = openIfIds();
    if (ids.includes(ruleId)) return;
    ifOpenIds = { nodeId: node.id, ids: [...ids, ruleId] };
  }

  // Rebuild + persist a trigger's rule list. Empty rules (no `if`, no `do`)
  // are dropped from what's SAVED (declutter — a blank rule is a no-op either
  // way); the list becomes the single source of truth, so the legacy
  // enterIf/onEnter (or exitIf/onExit) fields are migrated away on every edit.
  function persistRules(key: TriggerKey, rules: LogicRule[]) {
    const logic = { ...(node.data.logic ?? {}) };
    const kept = rules.filter((r) => r.if !== undefined || (r.do?.length ?? 0) > 0);
    if (kept.length) logic[key] = kept;
    else delete logic[key];
    if (key === 'enter') {
      delete logic.enterIf;
      delete logic.onEnter;
    } else {
      delete logic.exitIf;
      delete logic.onExit;
    }
    updateNodeData(node.id, { logic });
  }

  // IF — a rule's guard (same ConditionBuilder vocabulary as choices).
  function setRuleGuard(key: TriggerKey, ruleId: string, next: LogicNode | undefined) {
    const rules = rulesFor(key).map((r) => {
      if (r.id !== ruleId) return r;
      if (next === undefined) {
        const { if: _drop, ...rest } = r;
        return rest;
      }
      return { ...r, if: next };
    });
    addExtra(key, ruleId); // stay visible even if this clears it to empty
    persistRules(key, rules);
  }

  // DO → Memory for a rule (arrive = enter rules, leave = exit rules).
  function setRuleActions(key: TriggerKey, ruleId: string, actions: Action[]) {
    const rules = rulesFor(key).map((r) => {
      if (r.id !== ruleId) return r;
      if (!actions.length) {
        const { do: _drop, ...rest } = r;
        return rest;
      }
      return { ...r, do: actions };
    });
    addExtra(key, ruleId); // stay visible even if this clears it to empty
    persistRules(key, rules);
  }

  // × — explicitly drop one rule from the stack (distinct from clearing its
  // IF/DO, which keeps the card around as a draft).
  function removeRule(key: TriggerKey, ruleId: string) {
    const rules = rulesFor(key).filter((r) => r.id !== ruleId);
    removeExtra(key, ruleId);
    ifOpenIds = { nodeId: node.id, ids: openIfIds().filter((id) => id !== ruleId) };
    persistRules(key, rules);
  }

  // ── Bindings projection — the value reads the markup makes into state ───────
  // ENGINE-AWARE: reuses the shared token scanner (scanTokens + classifyToken)
  // so a binding is detected in EVERY engine, not just legacy `{{ }}` — a
  // `value` chip IS a variable read: legacy/remark `{{ score }}` AND Markdoc
  // `{% $player_name %}`. First-seen order; declared = the var (or its dotted
  // root) is in scenario.variables. Filters stay off the name (`score | round`
  // reads `score`).
  let bindings = $derived.by(() => {
    const content = node.data.content ?? '';
    const seen = new Map<string, boolean>();
    for (const tok of scanTokens(content)) {
      const spec = classifyToken(tok.text, engine);
      if (spec?.kind !== 'value') continue;
      const name = spec.label.split('|')[0].trim();
      if (!name || seen.has(name)) continue;
      const root = name.split('.')[0];
      seen.set(
        name,
        variables.some((v) => v.id === name || v.id === root)
      );
    }
    return [...seen.entries()].map(([name, declared]) => ({ name, declared }));
  });
</script>

<!-- One flex column: the pinned lens strip (base lenses + the transient editor
     tab) over the scrolling body. The strip is ALWAYS visible so opening an
     editor never hides the base navigation (dd-2026-07-07 §4, revised). -->
<div class="flex min-h-0 flex-1 flex-col">
  <!-- lens strip — quiet text tabs, family-coloured dot, accent underline.
       Rendered from the LENSES registry (dd-2026-07-07, L1). The transient
       editor tab rides at the right, visually SUBORDINATE (no family dot, an
       italic label, a kind glyph, its own × ) so it never reads as a base lens. -->
  <!-- The strip SCROLLS rather than clipping. In a narrow rail the last lens
       (Ending, or a Mode-contributed one like Regions) used to be cut off
       mid-word with no way to reach it — navigation you cannot see is
       navigation you do not have. Each tab keeps its width so the row scrolls
       instead of squashing every label. -->
  <!-- 2026-08-17 — this strip WRAPS; it does not scroll. It used to scroll with
       the scrollbar hidden behind a scroll-shadow edge fade, which looked calm
       but made a clipped tab unreachable: with no visible scrollbar and no
       horizontal wheel there is no way to get to it. The owner hit exactly that
       — `Regions` in Video Mode could not be reached once the rail narrowed.
       Navigation you cannot see is navigation you do not have, so the strip now
       grows a second line rather than hiding a tab. The edge fade goes with the
       scroll it was cueing.

       The tabs are PILLS, not underlines. An underline tab assumes a single row:
       once the strip wraps, the first line's underlines float in space with no
       rule beneath them, which is what the owner saw and called "not the best".
       A filled pill reads the same on any line, so wrapping stops looking like a
       mistake. The container keeps its own bottom rule, which still separates
       the strip from the panel however many lines it takes. -->
  <div
    class="flex flex-none flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-border px-3 py-2"
  >
    {#each stripLenses as lens (lens.id)}
      {@const count = lensCount(lens.id)}
      <button
        type="button"
        data-tour={lens.id === 'paths' ? 'lens-paths' : undefined}
        onclick={() => selectBaseLens(lens.id)}
        title={lens.blurb}
        aria-current={!showEditor && effectiveLens === lens.id ? 'true' : undefined}
        class="flex flex-none items-center gap-2 whitespace-nowrap rounded-md px-2 py-1 text-[12.5px] transition-colors {!showEditor &&
        effectiveLens === lens.id
          ? 'bg-surface-2 font-medium text-fg ring-1 ring-border'
          : 'text-fg-faint hover:bg-surface-2/50 hover:text-fg-muted'}"
      >
        <span class="h-[7px] w-[7px] rounded-sm {lensDot[lens.id]}"></span>
        {lens.label}
        {#if count}<span class="text-[10px] text-fg-faint">{count}</span>{/if}
      </button>
    {/each}

    {#if selection}
      <!-- the ONE transient editor tab — a VSCode-style preview tab. A hairline
           divider + italic + a warning/∑ glyph mark it as a DIFFERENT level from
           the base lenses; its × (also save/cancel inside) closes it and returns
           to the previously-active lens (dd §4, revised, thrice-confirmed). -->
      <span class="ml-1 h-4 w-px flex-none self-center bg-border" aria-hidden="true"></span>
      <div
        class="flex items-center gap-1 rounded-md px-2 py-1 {showEditor
          ? 'bg-surface-2 ring-1 ring-border'
          : ''}"
      >
        <button
          type="button"
          onclick={() => (showEditor = true)}
          title="Editing: {transientLabel}"
          class="flex items-center gap-1.5 text-[12.5px] italic transition-colors {showEditor
            ? 'text-fg'
            : 'text-fg-faint hover:text-fg-muted'}"
        >
          <span
            aria-hidden="true"
            class="text-[11px] not-italic {selection.kind === 'computed'
              ? FAMILY.memory.text
              : 'text-warning'}">{transientGlyph}</span
          >
          <span class="max-w-[15ch] truncate">{transientLabel}</span>
        </button>
        <button
          type="button"
          onclick={() => onclear?.()}
          title="Close"
          aria-label="Close {transientLabel}"
          class="flex-none rounded p-0.5 text-fg-faint transition-colors hover:bg-danger/10 hover:text-danger"
        >
          <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
    {/if}
  </div>

  {#if showEditor && selection?.kind === 'logic-block'}
    <!-- the inline logic-block BUILDER owns the body (its own head + Insert
         footer); the transient tab names it. Keyed on cfg so binding a different
         block re-seeds instead of reusing stale builder state. -->
    {#key selection.cfg}
      <InlineLogicBlockBuilder
        kind={selection.cfg.kind}
        selectableKind={selection.cfg.selectableKind ?? false}
        rawMode={selection.cfg.rawMode ?? false}
        edit={selection.cfg.edit}
        {variables}
        {computed}
        {caps}
        oninsert={(snippet) => oninsert?.(snippet)}
        onsave={(save) => onapply?.(save)}
        oncancel={() => onclear?.()}
        {onnavigate}
      />
    {/key}
  {:else if showEditor && selection?.kind === 'computed'}
    <!-- the computed-variable DEFINITION editor owns the body. -->
    <ComputedEditor
      id={selection.id}
      onsaved={() => onclear?.()}
      oncancel={() => onclear?.()}
      {onnavigate}
    />
  {:else}
    <!-- the lens body — scrolls under the pinned strip. -->
    <div
      class="min-h-0 flex-1 overflow-y-auto px-4 py-4 {bodyLens === 'regions'
        ? 'overscroll-contain [scrollbar-gutter:stable]'
        : ''}"
      data-regions-scrollport={bodyLens === 'regions' ? mode : undefined}
    >
      {#if bodyLens === 'paths'}
        <!-- Paths — this Scene's routing choices (rows moved from the center; dd L2).
       Row click → onselect({kind:'choice'}) → the choice-definition takeover. -->
        <PathsLens
          nodeId={node.id}
          selected={selection}
          {onselect}
          onreveal={onshowmarker}
          {onplace}
          {onaddpath}
          {onrevealcapture}
          {onplacecapture}
          {onaddcapture}
        />
      {:else if bodyLens === 'facilitation'}
        <!-- Whole-Scene presenter context. Keying by Scene guarantees the lens flushes
             local drafts before navigation reuses this panel for another Scene. -->
        {#key node.id}
          <FacilitationLens nodeId={node.id} />
        {/key}
      {:else if bodyLens === 'ending'}
        <!-- Ending — how this Scene finishes (status, score, closing feedback).
       On a Scene that still has paths it explains why it is not an ending yet. -->
        <EndingLens nodeId={node.id} />
      {:else if bodyLens === 'style'}
        <StyleLens nodeId={node.id} />
      {:else if bodyLens === 'regions'}
        <!-- One contributed Regions lens id, with a body selected by the active
             pipeline. Image stays spatial; Video keeps its temporal controls. -->
        {#if mode === 'image'}
          <ImageRegionsLens nodeId={node.id} />
        {:else}
          <RegionsLens nodeId={node.id} />
        {/if}
      {:else if bodyLens === 'rules'}
        <div class="space-y-5">
          <!-- per-choice rules: WHEN you click …, TAKE THIS IF (routing guard,
         its own row), a stack of effect IF/DO rules, go to <target> -->
          {#if choices.length}
            <section class="space-y-3">
              <!-- SCOPED (transient tab): a plain, scoped caption so it never reads as
             the base "Rules" lens (owner: the editor's internals must not collide
             with the lens tabs). UNSCOPED: the "Choice rules" list sub-header. -->
              <div
                class={scopedChoice
                  ? 'text-[11px] font-medium text-fg-muted'
                  : 'text-[10px] font-semibold uppercase tracking-wider text-fg-faint'}
              >
                {scopedChoice ? 'This path’s logic' : 'Choice rules'}
              </div>
              {#each choices as o (o.id)}
                {@const edge = edgeFor(o.id)}
                {@const guard = edge ? guardOf(o.id) : undefined}
                {@const rules = edge ? effectRules(o.id) : []}
                {@const mismatch = placedLabelMismatch(o.id, o.label)}
                <div class="space-y-2">
                  {#if scopedChoice}
                    <!-- "Goes to" — a VIEW of the edge target where the DESTINATION
                     TEXT ITSELF is the tap-to-retarget affordance (mirrors the
                     Paths-lens row exactly: hover cue + arrow, opens the SAME
                     TargetPicker). Routing lives on the edge — this is a view +
                     shortcut, never a second routing path. Inside a choice-scoped
                     tab you otherwise can't SEE where the choice leads (dd-2026-07-04). -->
                    <div
                      class="flex items-center gap-2 rounded-xl bg-inset px-3.5 py-2 text-[12.5px]"
                    >
                      <span class="h-2 w-2 shrink-0 rounded-sm {FAMILY.context.dot}"></span>
                      <span class="text-fg-faint">Goes to</span>
                      {#if edge?.target}
                        <button
                          type="button"
                          onclick={() => (goesToPicker = goesToPicker === o.id ? null : o.id)}
                          class="inline-flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-surface-2/60"
                          title="Tap to re-target: change where this choice leads"
                          aria-label="Change destination: “{o.label || 'this choice'}”"
                        >
                          <span class="min-w-0 truncate font-semibold {FAMILY.context.text}"
                            >{targetTitle(edge.target)}</span
                          >
                          <svg
                            class="h-3 w-3 shrink-0 text-fg-faint"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                          >
                            <path
                              stroke-linecap="round"
                              stroke-linejoin="round"
                              d="M5 12h14M13 6l6 6-6 6"
                            />
                          </svg>
                        </button>
                      {:else}
                        <button
                          type="button"
                          onclick={() => (goesToPicker = goesToPicker === o.id ? null : o.id)}
                          class="min-w-0 rounded-md px-1.5 py-0.5 text-left italic text-fg-faint transition-colors hover:bg-surface-2/60 hover:text-accent"
                          title="Choose a destination for this choice"
                          aria-label="Choose a destination: “{o.label || 'this choice'}”"
                        >
                          Not connected. Choose a destination
                        </button>
                      {/if}
                    </div>
                    {#if goesToPicker === o.id}
                      <TargetPicker
                        nodeId={node.id}
                        output={o}
                        onclose={() => (goesToPicker = null)}
                      />
                    {/if}
                  {/if}
                  <!-- header: WHEN you click …, the routing guard (a DIFFERENT
                 concept from an effect rule's IF — this gates whether the
                 click routes anywhere at all, not whether an effect fires) -->
                  <div class="rounded-xl bg-inset px-3.5 pb-2.5 pt-0.5">
                    <div class="flex items-start gap-3 py-2.5">
                      <span
                        class="w-9 shrink-0 pt-px text-[10px] font-bold tracking-wider text-fg-faint"
                        >WHEN</span
                      >
                      <span class="min-w-0 text-[13px] text-fg-muted"
                        >you click <button
                          type="button"
                          onclick={() => showWhere(o.id)}
                          class="font-semibold text-fg underline decoration-dotted decoration-fg-faint/40 underline-offset-2 transition-colors hover:decoration-accent hover:text-accent"
                          title="Show where this appears"
                          aria-label="Show where “{o.label ||
                            'this choice'}” appears in the content"
                          >“{o.label || 'this choice'}”</button
                        >{#if showHint?.id === o.id}<span
                            class="ml-2 text-[11px] italic text-fg-faint">{showHint.text}</span
                          >{/if}</span
                      >
                    </div>
                    {#if mismatch}
                      <div class="-mt-1 pb-1 pl-12 text-[11px] text-fg-faint">
                        placed as <span class="text-fg-muted">“{mismatch}”</span>
                      </div>
                    {/if}

                    <div class="flex items-start gap-3 border-t border-border py-2.5">
                      <span
                        class="mt-0.5 inline-flex shrink-0 items-center rounded-md border {FAMILY
                          .context.border} {FAMILY.context
                          .bg} px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wider {FAMILY
                          .context.text}"
                      >
                        Take this if
                      </span>
                      <div class="min-w-0 flex-1">
                        {#if edge}
                          {#if guardVisible(edge.id, guard)}
                            <ConditionBuilder
                              value={guard}
                              {variables}
                              {computed}
                              onchange={(next) => setGuard(o.id, next)}
                              seedWhenEmpty
                            />
                          {:else}
                            <button
                              type="button"
                              onclick={() => openGuard(edge.id)}
                              class="rounded-md px-1.5 py-0.5 text-[11px] font-medium text-fg-faint transition-colors hover:bg-surface-2/60 hover:text-accent"
                              title="Gate whether choosing this routes anywhere"
                              aria-label="Add routing condition: {o.label || 'this choice'}"
                            >
                              + Condition
                            </button>
                          {/if}
                        {:else}
                          <span class="text-[12px] italic text-fg-faint"
                            >Connect this choice to a Scene to gate it.</span
                          >
                        {/if}
                      </div>
                    </div>
                  </div>

                  <!-- effect-rule stack: each rule's own optional IF + DO -->
                  {#if edge}
                    {#each rules as rule, i (rule.id)}
                      <div class="rounded-xl bg-inset px-3.5 pb-2.5 pt-0.5">
                        <div class="flex items-start gap-3 py-2.5">
                          {#if i === 0}
                            <span
                              class="w-9 shrink-0 pt-px text-[10px] font-bold tracking-wider text-fg-faint"
                              >RULE</span
                            >
                          {:else}
                            <span
                              class="w-9 shrink-0 pt-px text-[10px] font-bold tracking-wider text-fg-faint"
                              >AND</span
                            >
                            <span class="text-[11px] text-fg-faint">rule {i + 1}</span>
                          {/if}
                          {#if !effectIfVisible(edge.id, rule)}
                            <button
                              type="button"
                              onclick={() => openEffectIf(edge.id, rule.id)}
                              class="ml-auto shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-fg-faint transition-colors hover:bg-surface-2/60 hover:text-accent"
                              title="Run this effect only IF a condition holds"
                              aria-label="Add condition: you click “{o.label || 'this choice'}”"
                            >
                              + If
                            </button>
                          {/if}
                          <button
                            type="button"
                            onclick={() => removeEffectRule(o.id, rule.id)}
                            class="{effectIfVisible(edge.id, rule)
                              ? 'ml-auto'
                              : ''} shrink-0 rounded-md p-1 text-fg-faint transition-colors hover:bg-danger/10 hover:text-danger"
                            title="Remove this rule"
                            aria-label="Remove rule {i + 1}: you click “{o.label || 'this choice'}”"
                          >
                            <svg
                              class="h-3 w-3"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                stroke-width="2"
                                d="M6 18L18 6M6 6l12 12"
                              />
                            </svg>
                          </button>
                        </div>
                        {#if effectIfVisible(edge.id, rule)}
                          <div class="flex items-start gap-3 border-t border-border py-2.5">
                            <span
                              class="w-9 shrink-0 pt-1.5 text-[10px] font-bold tracking-wider text-fg-faint"
                              >IF</span
                            >
                            <div class="min-w-0 flex-1">
                              <ConditionBuilder
                                value={rule.if}
                                {variables}
                                {computed}
                                onchange={(next) => setEffectRuleGuard(o.id, rule.id, next)}
                              />
                            </div>
                          </div>
                        {/if}
                        <div class="flex items-start gap-3 border-t border-border py-2.5">
                          <span
                            class="w-9 shrink-0 pt-1.5 text-[10px] font-bold tracking-wider text-fg-faint"
                            >DO</span
                          >
                          <div class="min-w-0 flex-1 space-y-2.5">
                            <div class="flex items-center gap-1.5">
                              <span class="h-2 w-2 rounded-sm {FAMILY.memory.dot}"></span>
                              <span class="text-[11px] font-semibold {FAMILY.memory.text}"
                                >{FAMILY.memory.label}</span
                              >
                            </div>
                            <ActionsEditor
                              actions={rule.do ?? []}
                              {variables}
                              onchange={(next) => setEffectRuleActions(o.id, rule.id, next)}
                            />
                          </div>
                        </div>
                      </div>
                    {/each}
                    <button
                      type="button"
                      onclick={() => addEffectRule(o.id)}
                      class="ml-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-fg-faint transition-colors hover:bg-surface-2/60 hover:text-accent"
                      title="Add another IF/DO effect rule for this choice"
                      aria-label="Add rule: you click “{o.label || 'this choice'}”"
                    >
                      + Add rule
                    </button>
                    {#if edge?.target && !scopedChoice}
                      <!-- unscoped Rules list: the destination summary. Scoped, the
                       tap-to-retarget "Goes to …" row at the top owns this. -->
                      <div class="flex items-center gap-1.5 px-1 text-[12.5px]">
                        <span class="h-2 w-2 rounded-sm {FAMILY.context.dot}"></span>
                        <span class={FAMILY.context.text}
                          >go to <span class="font-semibold">{targetTitle(edge.target)}</span></span
                        >
                      </div>
                    {/if}
                  {:else}
                    <div class="px-1">
                      <span class="text-[12px] italic text-fg-faint"
                        >Connect this choice to add effects.</span
                      >
                    </div>
                  {/if}
                </div>
              {/each}
            </section>
          {/if}

          <!-- scene lifecycle rules: WHEN you arrive / leave, a stack of IF/DO rules -->
          {#if showSceneRules}
            <section class="space-y-3" aria-labelledby={sceneRulesHeadingId}>
              <!-- SCOPED (transient tab): plain scoped caption; UNSCOPED: the list
             sub-header. Same collision-avoidance as the choice header above.
             A real heading with tabindex="-1": it is the landing target of the
             markup column's ⚡ shortcut, so it must be focusable AND announced. -->
              <h3
                bind:this={sceneRulesHeadingEl}
                id={sceneRulesHeadingId}
                tabindex="-1"
                class="outline-none {scopedScene
                  ? 'text-[11px] font-medium text-fg-muted'
                  : 'text-[10px] font-semibold uppercase tracking-wider text-fg-faint'}"
              >
                {scopedScene ? 'This scene’s rules' : 'Scene rules'}
              </h3>
              {#each visibleTriggers as t (t.key)}
                {@const rules = rulesFor(t.key)}
                <div class="space-y-2">
                  {#each rules as rule, i (rule.id)}
                    <div class="rounded-xl bg-inset px-3.5 pb-2.5 pt-0.5">
                      <div class="flex items-start gap-3 py-2.5">
                        {#if i === 0}
                          <span
                            class="w-9 shrink-0 pt-px text-[10px] font-bold tracking-wider text-fg-faint"
                            >WHEN</span
                          >
                          <span class="text-[13px] text-fg-muted">{t.when}</span>
                        {:else}
                          <span
                            class="w-9 shrink-0 pt-px text-[10px] font-bold tracking-wider text-fg-faint"
                            >AND</span
                          >
                          <span class="text-[11px] text-fg-faint">rule {i + 1}</span>
                        {/if}
                        {#if !ifVisible(rule)}
                          <button
                            type="button"
                            onclick={() => openIf(rule.id)}
                            class="ml-auto shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-fg-faint transition-colors hover:bg-surface-2/60 hover:text-accent"
                            title="Run these effects only IF a condition holds"
                            aria-label="Add condition, when {t.when}"
                          >
                            + If
                          </button>
                        {/if}
                        <button
                          type="button"
                          onclick={() => removeRule(t.key, rule.id)}
                          class="{ifVisible(rule)
                            ? 'ml-auto'
                            : ''} shrink-0 rounded-md p-1 text-fg-faint transition-colors hover:bg-danger/10 hover:text-danger"
                          title="Remove this rule"
                          aria-label="Remove rule {i + 1}, when {t.when}"
                        >
                          <svg
                            class="h-3 w-3"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                          >
                            <path
                              stroke-linecap="round"
                              stroke-linejoin="round"
                              stroke-width="2"
                              d="M6 18L18 6M6 6l12 12"
                            />
                          </svg>
                        </button>
                      </div>
                      {#if ifVisible(rule)}
                        <div class="flex items-start gap-3 border-t border-border py-2.5">
                          <span
                            class="w-9 shrink-0 pt-1.5 text-[10px] font-bold tracking-wider text-fg-faint"
                            >IF</span
                          >
                          <div class="min-w-0 flex-1">
                            <ConditionBuilder
                              value={rule.if}
                              {variables}
                              {computed}
                              onchange={(next) => setRuleGuard(t.key, rule.id, next)}
                            />
                          </div>
                        </div>
                      {/if}
                      <div class="flex items-start gap-3 border-t border-border py-2.5">
                        <span
                          class="w-9 shrink-0 pt-1.5 text-[10px] font-bold tracking-wider text-fg-faint"
                          >DO</span
                        >
                        <div class="min-w-0 flex-1 space-y-2.5">
                          <div class="flex items-center gap-1.5">
                            <span class="h-2 w-2 rounded-sm {FAMILY.memory.dot}"></span>
                            <span class="text-[11px] font-semibold {FAMILY.memory.text}"
                              >{FAMILY.memory.label}</span
                            >
                          </div>
                          <ActionsEditor
                            actions={rule.do ?? []}
                            {variables}
                            onchange={(next) => setRuleActions(t.key, rule.id, next)}
                          />
                        </div>
                      </div>
                    </div>
                  {/each}
                  <button
                    type="button"
                    onclick={() => addRule(t.key)}
                    class="ml-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-fg-faint transition-colors hover:bg-surface-2/60 hover:text-accent"
                    title="Add another IF/DO rule for this trigger"
                    aria-label="Add rule, when {t.when}"
                  >
                    + Add rule
                  </button>
                </div>
              {/each}
              {#if missingTriggers.length}
                <div class="flex flex-wrap items-center gap-2">
                  {#each missingTriggers as t (t.key)}
                    <button
                      type="button"
                      onclick={() => addRule(t.key)}
                      class="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-border px-2.5 py-1.5 text-[12px] font-medium text-fg-faint transition-colors hover:border-accent/50 hover:text-accent"
                      title="Add trigger, WHEN {t.when}, IF …, DO …"
                      aria-label="Add trigger, when {t.when}"
                    >
                      <svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          stroke-width="2"
                          d="M12 4v16m8-8H4"
                        />
                      </svg>
                      when {t.when}
                    </button>
                  {/each}
                </div>
              {/if}
            </section>
          {/if}

          <!-- Captures — player-input outputs authored as capture-EFFECTS
               (dd-2026-07-10 split): "DO capture → var (type)" with the type,
               bound var, validation/options. Scene-wide, unscoped only. -->
          {#if captureUnscoped}
            <CaptureRules nodeId={node.id} />
          {/if}
        </div>
      {:else}
        <!-- Reads (the old Bindings lens) — read-only {{ }} reads into state -->
        <div class="space-y-3">
          {#if bindings.length === 0}
            <p class="text-[12px] italic text-fg-faint">
              Nothing read from state yet: insert a logic block to show a value in this Scene.
            </p>
          {:else}
            <div>
              {#each bindings as b (b.name)}
                <div class="flex items-center gap-2.5 border-t border-border py-2 first:border-t-0">
                  <span class="h-2 w-2 shrink-0 rounded-sm {FAMILY.content.dot}"></span>
                  <!-- Braces are engine-native: legacy/remark `{{ name }}`, Markdoc `{% $name %}`.
                 Reuse the engine's own `binding()` so the read reads back exactly as authored. -->
                  <span class="font-mono text-[12.5px] {FAMILY.content.text}"
                    >{capabilitiesFor(engine).binding(b.name)}</span
                  >
                  <span
                    class="ml-auto text-[10.5px] {b.declared ? 'text-fg-faint' : 'text-warning'}"
                  >
                    {b.declared ? 'reads state' : 'undeclared variable'}
                  </span>
                </div>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
</div>
