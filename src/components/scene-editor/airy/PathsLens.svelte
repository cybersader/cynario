<script lang="ts">
  // The PATHS lens body (dd-2026-07-07, L2). This Scene's routing choices as
  // rows — label, connection target, a compact guard/effects summary — plus
  // the "+ Add path" creation affordance. MOVED verbatim from SceneSource's
  // below-markup CHOICES section (§3 center-empties rule): the center now
  // authors the substrate (markup), the rail authors the paths.
  //
  // Row click (its Logic entry / the rule summary) → onselect({kind:'choice'}) →
  // the SAME choice-definition takeover a choice chip opens today (Region B's
  // scoped Rules). Label editing, re-target picker, delete stay INLINE on the
  // row — the balloon-safe move (dd §7 risk note): nothing an author could do
  // before becomes impossible.
  //
  // SLICE-3 (dd-2026-07-10 capture split): the ask/capture rows now fold in below
  // the routes as their own rows — label, placement tie, "captures → var". Their
  // behaviour (var/type/validation) is authored in the Rules lens as a capture
  // EFFECT; the interim InputsSection sub-section is dissolved.
  import {
    currentScenario,
    addOutput,
    updateOutput,
    removeOutput,
    updateNodeData,
  } from '@/stores/scenarioStore';
  import { PATH_LABELS } from '@/stores/settingsStore';
  import { getChoice, type Output, type ScenarioNode } from '@/types/scenario';
  import type { Action, LogicNode } from '@/lib/logic/types';
  import { isPlayTerminal } from '@/lib/runtime/resultSummary';
  import { outcomePresentation, type OutcomePresentation } from '@/lib/outcomePresentation';
  import { FAMILY, type EffectFamily, type SceneSelection } from '../shared';
  import {
    isInputOutput,
    removeInput as makeRemoveInput,
    INPUT_TYPE_DEFS,
    type InputType,
  } from '../inputsLogic';
  import { regionsFor, colorForRegion } from '@/lib/video/videoScene';
  import { choiceMarkerOccurrences, inputMarkerOccurrences } from '@/lib/markup/choiceMarkers';
  import TargetPicker from './TargetPicker.svelte';
  import OutcomeIndicator from '@/components/OutcomeIndicator.svelte';

  let {
    nodeId,
    selected = null,
    onselect,
    onreveal,
    onplace,
    onaddpath,
    onrevealcapture,
    onplacecapture,
    onaddcapture,
  }: {
    nodeId: string;
    /** The element the takeover is bound to — drives the row highlight. */
    selected?: SceneSelection;
    /** Bubble a selection up so the choice-definition takeover opens in Region B. */
    onselect?: (_sel: SceneSelection) => void;
    /**
     * Reveal + flash a PLACED choice's `[…](choice:id)` marker in the source
     * (the existing "show me where this is clickable" bridge, cycling multiples).
     * Returns the placement result so the box can show a "1 of N" cycle hint.
     */
    onreveal?: (_id: string) => { placed: boolean; count: number; index: number };
    /** Place an UNPLACED choice's marker inline as one undoable step (SceneSource). */
    onplace?: (_id: string) => void;
    /** Add a path AND place its marker together as one undoable step (SceneSource). */
    onaddpath?: () => void;
    /** Reveal + flash a PLACED capture's `[…](input:id)` marker (cycling multiples). */
    onrevealcapture?: (_id: string) => { placed: boolean; count: number; index: number };
    /** Place an UNPLACED capture's marker inline as one undoable step (SceneSource). */
    onplacecapture?: (_id: string) => void;
    /** Add a capture AND place its marker together as one undoable step (SceneSource). */
    onaddcapture?: () => void;
  } = $props();

  const scenario = $derived($currentScenario);
  const node = $derived(scenario?.nodes.find((n) => n.id === nodeId));
  const labels = PATH_LABELS;
  // The committed Scene content — the source of truth for whether each choice is
  // PLACED (its `[…](choice:id)` marker lives in the prose). A store-driven place
  // commits synchronously, so a box flips to "in the text" the instant it lands.
  const content = $derived(node?.data.content ?? '');
  function placementCount(outputId: string): number {
    return choiceMarkerOccurrences(content, outputId).length;
  }
  function capturePlacementCount(outputId: string): number {
    return inputMarkerOccurrences(content, outputId).length;
  }
  // Friendly type word for a capture row's "captures → var (type)" descriptor.
  const TYPE_LABEL: Record<string, string> = Object.fromEntries(
    INPUT_TYPE_DEFS.map((d) => [d.type, d.label])
  );
  function captureTypeLabel(o: Output): string {
    return TYPE_LABEL[(o.type ?? 'text') as InputType] ?? 'Text';
  }

  // Transient per-box cycle hint ("1 of 2") after a reveal click — mirrors the
  // scoped choice card's hint; the flash itself says it for a single placement.
  let revealHint = $state<{ id: string; text: string } | null>(null);
  let revealTimer: ReturnType<typeof setTimeout> | undefined;
  function reveal(outputId: string) {
    const res = onreveal?.(outputId) ?? { placed: false, count: 0, index: 0 };
    clearTimeout(revealTimer);
    revealHint =
      res.placed && res.count > 1 ? { id: outputId, text: `${res.index} of ${res.count}` } : null;
    if (revealHint) revealTimer = setTimeout(() => (revealHint = null), 2400);
  }
  // Routing choices = activate-to-route outputs. Captures (player-input outputs)
  // fold in below as their own rows (dd-2026-07-10 capture split): a capture row
  // shows "captures → var" where a choice shows a goes-to, and its behaviour
  // (var/type/validation) is authored in the Rules lens as a capture-EFFECT.
  const choices = $derived((node?.data.outputs ?? []).filter((o) => !isInputOutput(o)));
  const captures = $derived((node?.data.outputs ?? []).filter((o) => isInputOutput(o)));
  // Region-backed rows (Video Mode) carry a color swatch matching the stage /
  // timeline / Regions lens — cross-surface identity at a glance (sprint 2). Only
  // outputs with a VALID region qualify (regionsFor already fail-closes bad ones).
  const regions = $derived(node ? regionsFor(node) : new Map<string, unknown>());

  function selectChoice(outputId: string) {
    onselect?.({ kind: 'choice', outputId });
  }
  function isChoiceSelected(outputId: string): boolean {
    return selected?.kind === 'choice' && selected.outputId === outputId;
  }

  // Field-scoped output edit through the store's output:update op — a label
  // tweak is one small inverse, not a whole-array node:update rewrite.
  function patchOutput(id: string, patch: Partial<Output>) {
    updateOutput(nodeId, id, patch);
  }
  function addChoice() {
    if (!node) return;
    // Adding a path AUTO-PLACES its marker: the box + its `[…](choice:id)`
    // placement land TOGETHER as one undoable action (SceneSource reads the live
    // editor caret/content, then a store transaction commits both). Fallback (no
    // host bridge — e.g. a standalone mount): the bare output:add, box only.
    if (onaddpath) onaddpath();
    else addOutput(nodeId, { type: 'button', label: `New ${labels.pathLower}` });
  }
  function removeChoice(id: string) {
    if (!node?.data.outputs) return;
    // output:remove atomically drops the output AND its edge, with an
    // edge-restoring, index-correct inverse — ONE undo step.
    removeOutput(nodeId, id);
    if (isChoiceSelected(id)) onselect?.(null); // don't leave the takeover on a ghost
  }

  // ── captures (player-input outputs) ─────────────────────────────────────────
  // Add a capture AND auto-place its `[label](input:id)` marker as one undoable
  // transaction (mirrors addChoice → SceneSource.addCapturePlaced). Fallback (no
  // host bridge, e.g. a standalone mount): the bare input-Output + capture wiring
  // through addOutput, box only.
  function addCapture() {
    if (!node) return;
    if (onaddcapture) onaddcapture();
    else addOutput(nodeId, { type: 'text', label: 'Your answer', input: { var: '' } });
  }
  // Remove a capture: drop the input-Output AND the capture Action it owned from
  // onExit, in ONE node:update (one undo step) — the pure round-trip lives in
  // inputsLogic.removeInput, mirroring the dissolved InputsSection's remove.
  function removeCapture(id: string) {
    if (!node) return;
    const edit = makeRemoveInput(node.data.outputs ?? [], node.data.logic?.onExit ?? [], id);
    updateNodeData(nodeId, {
      outputs: edit.outputs,
      logic: { ...(node.data.logic ?? {}), onExit: edit.onExit },
    });
    if (isChoiceSelected(id)) onselect?.(null);
  }
  function revealCapture(outputId: string) {
    const res = onrevealcapture?.(outputId) ?? { placed: false, count: 0, index: 0 };
    clearTimeout(revealTimer);
    revealHint =
      res.placed && res.count > 1 ? { id: outputId, text: `${res.index} of ${res.count}` } : null;
    if (revealHint) revealTimer = setTimeout(() => (revealHint = null), 2400);
  }

  // ── tap-to-connect (the picker itself lives in TargetPicker — shared with the
  //    choice-scoped editor's "Goes to … [change]" shortcut so both write the
  //    same edge mutation; this lens only owns which row's picker is open) ─────
  let pickerFor = $state<string | null>(null);
  function edgeFor(outputId: string) {
    return scenario ? (getChoice(scenario, nodeId, outputId).edge ?? null) : null;
  }
  function targetNode(outputId: string): ScenarioNode | null {
    const edge = edgeFor(outputId);
    return edge ? (scenario?.nodes.find((n) => n.id === edge.target) ?? null) : null;
  }

  function targetOutcome(target: ScenarioNode): OutcomePresentation | null {
    if (target.data.outcome) {
      return outcomePresentation({
        terminalOutcome: target.data.outcome,
        statuses: scenario?.statuses,
      });
    }
    if (scenario && isPlayTerminal(scenario, target.id)) return outcomePresentation();
    return null;
  }

  // ── effect summary (READ-ONLY) — the Memory, Content, Context alphabet,
  //    distilled from the edge logic + the choice's mark, shown as colored text. ──
  type SummaryChip = { family: EffectFamily; text: string };

  function valueText(v: LogicNode): string {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      if ('var' in v) return String((v as { var: unknown }).var);
      return 'value';
    }
    if (typeof v === 'boolean') return v ? 'yes' : 'no';
    return String(v);
  }

  const OP_WORDS: Record<string, string> = {
    '==': 'is',
    '!=': 'is not',
    '>': '>',
    '>=': '≥',
    '<': '<',
    '<=': '≤',
    in: 'in',
    contains: 'has',
  };

  function summarizeCondition(cond: LogicNode | undefined): string | null {
    if (cond == null) return null;
    if (typeof cond !== 'object' || Array.isArray(cond)) return valueText(cond);
    const key = Object.keys(cond)[0];
    if (!key) return null;
    const arg = (cond as Record<string, LogicNode>)[key];
    if (key === 'var') return valueText(cond);
    if (key === 'not' || key === '!') {
      const inner = summarizeCondition(Array.isArray(arg) ? arg[0] : arg);
      return inner ? `not ${inner}` : null;
    }
    if (key === 'and' || key === 'or') {
      const parts = (Array.isArray(arg) ? arg : [arg])
        .map(summarizeCondition)
        .filter((p): p is string => !!p);
      return parts.length ? parts.join(key === 'and' ? ' and ' : ' or ') : null;
    }
    const op = OP_WORDS[key];
    if (op && Array.isArray(arg) && arg.length >= 2) {
      return `${valueText(arg[0])} ${op} ${valueText(arg[1])}`;
    }
    return 'condition';
  }

  function summarizeAction(a: Action): string {
    switch (a.type) {
      case 'set':
        return `${a.var} = ${valueText(a.value)}`;
      case 'inc':
        return `+${a.value != null ? valueText(a.value) : '1'} ${a.var}`;
      case 'dec':
        return `−${a.value != null ? valueText(a.value) : '1'} ${a.var}`;
      case 'toggle':
        return `toggle ${a.var}`;
      case 'setFlag':
        return `${a.var} = yes`;
      case 'clearFlag':
        return `${a.var} = no`;
      case 'add':
        return `add to ${a.var}`;
      case 'remove':
        return `remove from ${a.var}`;
      case 'clamp':
        return `clamp ${a.var}`;
      case 'capture':
        return `capture ${a.var}`;
      default:
        return 'effect';
    }
  }

  function effectSummary(output: Output): { condition: string | null; chips: SummaryChip[] } {
    const edge = edgeFor(output.id);
    const logic = edge?.data?.logic;
    const condition = summarizeCondition(logic?.guard ?? logic?.visibility?.condition);
    const chips: SummaryChip[] = [];
    for (const a of logic?.onChoice ?? [])
      chips.push({ family: 'memory', text: summarizeAction(a) });
    const mark = (output.metadata as { mark?: string } | undefined)?.mark;
    if (mark) chips.push({ family: 'content', text: `mark ${mark}` });
    if (edge) {
      const tgt = scenario?.nodes.find((n) => n.id === edge.target);
      if (tgt) chips.push({ family: 'context', text: `go to ${tgt.data.title || 'Untitled'}` });
    }
    return { condition, chips };
  }
</script>

{#if node}
  <div class="flex flex-col gap-1">
    {#each choices as output, i (output.id)}
      {@const tgt = targetNode(output.id)}
      {@const outcome = tgt ? targetOutcome(tgt) : null}
      {@const summary = effectSummary(output)}
      {@const placed = placementCount(output.id)}
      <div
        class="group relative -mx-2 rounded-xl px-2 py-3 transition-colors first:border-t-0 [&+&]:border-t [&+&]:border-border {isChoiceSelected(
          output.id
        )
          ? 'bg-accent/[0.06] ring-1 ring-inset ring-accent/30 [&+&]:border-transparent'
          : 'hover:bg-surface-2/40'}"
      >
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <div class="flex min-w-0 basis-full items-center gap-2">
            {#if regions.has(output.id)}
              <!-- region swatch: matches the stage / timeline / Regions-lens color -->
              <span
                class="h-2.5 w-2.5 shrink-0 rounded-full"
                style="background-color:{colorForRegion(output)}"
                title="Clickable video region"
                aria-hidden="true"
              ></span>
            {/if}
            <!-- The NAME is an inline-RENAME field, nothing more — clicking it must
                 NOT jump into the logic takeover (owner: "reads as I'm about to
                 rename it, but instead jumps into the logic block — jarring"). Only
                 the ⚡ Rules entry / the rule summary open the transient editor tab.
                 Region-backed (area) rows get this SAME editable label (they are
                 non-input outputs, so they flow through this row like any choice). -->
            <input
              value={output.label ?? ''}
              onchange={(e) =>
                patchOutput(output.id, { label: (e.target as HTMLInputElement).value })}
              placeholder={`${labels.path} label…`}
              title="Rename this path"
              aria-label="Path label"
              data-search-choice-id={output.id}
              class="min-w-0 flex-1 cursor-text rounded-md bg-transparent px-1 py-1 text-[15px] font-medium text-fg underline-offset-4 placeholder:text-fg-faint hover:bg-surface-2/60 hover:underline hover:decoration-fg-faint/50 hover:decoration-dotted focus:bg-inset focus:no-underline focus:outline-none focus:ring-1 focus:ring-accent coarse:min-h-11 coarse:border coarse:border-border coarse:bg-inset coarse:px-2"
            />
          </div>

          <!-- Placement tie — the box↔marker relationship, at a glance. PLACED:
               a quiet "In text" state that JUMPS to (reveals + flashes) the
               marker in the source, cycling through multiples. UNPLACED: a clear
               "Place in text" action that inserts the marker as one undoable
               step. Both routes go through the SAME store place() path. -->
          {#if placed > 0}
            <button
              type="button"
              onclick={() => reveal(output.id)}
              class="inline-flex flex-none items-center gap-1 rounded-md bg-accent/[0.08] px-1.5 py-1 text-[11.5px] font-medium text-accent transition-colors hover:bg-accent/[0.14]"
              title="Shows inline in the content: jump to it"
            >
              <svg
                class="h-3 w-3"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                aria-hidden="true"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M4 6h10M4 12h7M4 18h10M15 15l4 3-4 3M19 18H9"
                />
              </svg>
              <span>{revealHint?.id === output.id ? revealHint.text : 'In text'}</span>
              {#if placed > 1 && revealHint?.id !== output.id}
                <span class="text-accent-strong">×{placed}</span>
              {/if}
            </button>
          {:else}
            <button
              type="button"
              onclick={() => onplace?.(output.id)}
              disabled={!onplace}
              class="inline-flex flex-none items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-fg-faint transition-colors hover:bg-surface-2/60 hover:text-fg-muted disabled:cursor-not-allowed disabled:opacity-40"
              title="Not shown in the content yet: place it inline"
            >
              <svg
                class="h-3 w-3"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                aria-hidden="true"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
              </svg>
              <span>Place in text</span>
            </button>
          {/if}

          {#if tgt}
            <button
              type="button"
              onclick={() => (pickerFor = pickerFor === output.id ? null : output.id)}
              class="inline-flex min-w-0 max-w-full flex-none items-center gap-1.5 rounded-md px-1.5 py-1 text-[12px] font-medium text-fg-muted hover:bg-surface-2/60"
              title="Re-target from {tgt.data.title || 'Untitled'}"
              aria-label="Change destination from {tgt.data.title || 'Untitled'}"
            >
              {#if outcome}
                <OutcomeIndicator presentation={outcome} />
              {:else}
                <span class="h-[7px] w-[7px] shrink-0 rounded-full bg-fg-faint"></span>
              {/if}
              <span class="min-w-0 truncate text-fg">{tgt.data.title || 'Untitled'}</span>
              <svg
                class="h-3 w-3 text-fg-faint"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </button>
          {:else}
            <button
              type="button"
              data-tour={i === 0 ? 'connect-choice' : undefined}
              onclick={() => (pickerFor = pickerFor === output.id ? null : output.id)}
              class="inline-flex flex-none items-center gap-1.5 rounded-md bg-warning/10 px-2 py-1 text-[12px] font-medium text-warning hover:bg-warning/15"
              title="Not connected. Pick where this leads"
            >
              <span class="h-[7px] w-[7px] rounded-full bg-warning"></span>connect…
            </button>
          {/if}

          <!-- WHEN/IF/DO entry — opens the choice-definition takeover (Region B). -->
          <button
            type="button"
            onclick={() => selectChoice(output.id)}
            class="inline-flex flex-none items-center gap-1 rounded-md px-1.5 py-1 text-[12px] font-medium transition-colors {isChoiceSelected(
              output.id
            )
              ? 'text-accent'
              : 'text-fg-faint hover:bg-surface-2/60 hover:text-fg-muted'}"
            title="WHEN / IF / DO: the rules on this choice"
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
            Rules
          </button>

          <button
            type="button"
            onclick={() => removeChoice(output.id)}
            class="flex-none rounded-md p-1 text-fg-faint opacity-0 transition hover:text-failure focus:opacity-100 group-hover:opacity-100 coarse:p-3 coarse:opacity-100"
            title={`Remove ${labels.pathLower}`}
            aria-label={`Remove ${labels.pathLower}`}
          >
            <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        {#if summary.condition || summary.chips.length}
          <!-- the rule summary IS the affordance — click it to open the logic -->
          <button
            type="button"
            onclick={() => selectChoice(output.id)}
            class="-ml-1 mt-1 flex w-full flex-wrap items-center gap-x-4 gap-y-1.5 rounded-md px-2 py-1 text-left transition-colors hover:bg-surface-2/60"
            title="Edit the rules on this choice"
          >
            {#if summary.condition}
              <span class="font-mono text-[12px] text-fg-muted">
                <span class="font-semibold text-fg-faint">if</span>
                {summary.condition}
              </span>
            {/if}
            {#if summary.chips.length}
              <span class="text-[10px] font-semibold uppercase tracking-[0.1em] text-fg-faint"
                >does</span
              >
              {#each summary.chips as chip, ci (ci)}
                <span
                  class="inline-flex items-center gap-1.5 text-[12.5px] font-medium {FAMILY[
                    chip.family
                  ].text}"
                >
                  <span class="h-[7px] w-[7px] rounded-[2px] {FAMILY[chip.family].dot}"
                  ></span>{chip.text}
                </span>
              {/each}
            {/if}
          </button>
        {/if}

        {#if pickerFor === output.id}
          <TargetPicker {nodeId} {output} idx={i} onclose={() => (pickerFor = null)} />
        {/if}
      </div>
    {/each}

    <button
      type="button"
      data-tour="add-path"
      onclick={addChoice}
      class="mt-2 inline-flex items-center gap-2 self-start rounded-md px-1 py-2 text-[13px] font-medium text-fg-faint transition-colors hover:text-accent"
    >
      <svg class="h-[15px] w-[15px]" viewBox="0 0 24 24" fill="none" stroke="currentColor">
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
      </svg>
      {labels.addPath}
    </button>

    <!-- CAPTURE rows (dd-2026-07-10 capture split) — each player-input output as a
         row like any placed element: label, placement tie (same reveal/place +
         wave-1 feedback as choices), a "captures → var" descriptor where a choice
         shows a goes-to. The capture's behaviour (var/type/validation/options) is
         authored in the Rules lens as a capture-EFFECT — not here. -->
    {#each captures as capture (capture.id)}
      {@const placed = capturePlacementCount(capture.id)}
      <div
        class="group relative -mx-2 rounded-xl px-2 py-3 transition-colors [&+&]:border-t [&+&]:border-border hover:bg-surface-2/40"
      >
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <div class="flex min-w-0 basis-full items-center gap-2">
            <input
              value={capture.label ?? ''}
              onchange={(e) =>
                patchOutput(capture.id, { label: (e.target as HTMLInputElement).value })}
              placeholder="Capture prompt…"
              title="Rename this capture"
              aria-label="Capture label"
              class="min-w-0 flex-1 cursor-text rounded-md bg-transparent px-1 py-1 text-[15px] font-medium text-fg underline-offset-4 placeholder:text-fg-faint hover:bg-surface-2/60 focus:bg-inset focus:outline-none focus:ring-1 focus:ring-accent coarse:min-h-11 coarse:border coarse:border-border coarse:bg-inset coarse:px-2"
            />
          </div>

          <!-- Placement tie — same box↔marker relationship as a choice row, over
               the `[…](input:id)` marker. PLACED: a quiet "In text" that jumps to
               it; UNPLACED: "Place in text". Both fire wave-1 place-feedback. -->
          {#if placed > 0}
            <button
              type="button"
              onclick={() => revealCapture(capture.id)}
              class="inline-flex flex-none items-center gap-1 rounded-md bg-accent/[0.08] px-1.5 py-1 text-[11.5px] font-medium text-accent transition-colors hover:bg-accent/[0.14]"
              title="Shows inline in the content: jump to it"
            >
              <svg
                class="h-3 w-3"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                aria-hidden="true"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M4 6h10M4 12h7M4 18h10M15 15l4 3-4 3M19 18H9"
                />
              </svg>
              <span>{revealHint?.id === capture.id ? revealHint.text : 'In text'}</span>
              {#if placed > 1 && revealHint?.id !== capture.id}
                <span class="text-accent-strong">×{placed}</span>
              {/if}
            </button>
          {:else}
            <button
              type="button"
              onclick={() => onplacecapture?.(capture.id)}
              disabled={!onplacecapture}
              class="inline-flex flex-none items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-fg-faint transition-colors hover:bg-surface-2/60 hover:text-fg-muted disabled:cursor-not-allowed disabled:opacity-40"
              title="Not shown in the content yet: place it inline"
            >
              <svg
                class="h-3 w-3"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                aria-hidden="true"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
              </svg>
              <span>Place in text</span>
            </button>
          {/if}

          <!-- captures → var (type) — the capture's descriptor, in the Memory
               family (a capture writes memory). Where a choice shows its goes-to. -->
          <span
            class="inline-flex flex-none items-center gap-1.5 rounded-md px-1.5 py-1 text-[12px] font-medium"
            title="Configured in the Rules lens as a capture effect"
          >
            <span class="h-[7px] w-[7px] rounded-[2px] {FAMILY.memory.dot}"></span>
            <span class={FAMILY.memory.text}>
              captures →
              {#if capture.input?.var}
                <span class="font-mono">{capture.input.var}</span>
              {:else}
                <span class="italic text-fg-faint">set in Rules</span>
              {/if}
              <span class="text-fg-faint">({captureTypeLabel(capture)})</span>
            </span>
          </span>

          <button
            type="button"
            onclick={() => removeCapture(capture.id)}
            class="flex-none rounded-md p-1 text-fg-faint opacity-0 transition hover:text-failure focus:opacity-100 group-hover:opacity-100 coarse:p-3 coarse:opacity-100"
            title="Remove capture"
            aria-label="Remove capture"
          >
            <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      </div>
    {/each}

    <button
      type="button"
      onclick={addCapture}
      class="mt-2 inline-flex items-center gap-2 self-start rounded-md px-1 py-2 text-[13px] font-medium text-fg-faint transition-colors hover:text-accent"
    >
      <svg class="h-[15px] w-[15px]" viewBox="0 0 24 24" fill="none" stroke="currentColor">
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
      </svg>
      Add capture
    </button>
  </div>
{/if}
