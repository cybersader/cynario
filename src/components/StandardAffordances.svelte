<script lang="ts">
  /**
   * StandardAffordances — Slice C of the mode/render-pipeline modularization
   * (knowledge-base/01-working/dd-2026-07-06-mode-render-pipeline-modularization.md
   * §3b + §5). The SHARED affordance surface for the `default` render pipeline.
   *
   * This is the `'standard'` AffordanceSurface (renderPipeline.ts): the choice /
   * input / continue / outcome chain that used to live as a monolithic `{:else if}`
   * chain inside ScenarioPlayer, PLUS the inert re-implementation the editor
   * preview kept as a separate copy. One component, two mounts:
   *
   *   - `mode: 'play'`  — the player passes LIVE handlers + bindable input draft.
   *     Renders the full chain: outcome/completion → input page → choice buttons →
   *     continue passthrough.
   *   - `mode: 'preview'` — the editor preview passes the plain control list;
   *     everything renders INERT (every control `disabled`, no handler fires),
   *     matching the reduced input/choice controls the preview showed before.
   *
   * Guarded-paths suppression happens UPSTREAM (the caller filters inline-rendered
   * choices out of `buttonOutputs` / `controls` via `placementSuppressor`), so a
   * choice the body really renders inline never doubles as a button — and one the
   * active engine could NOT render inline keeps its button, so the Scene stays
   * playable (src/lib/markup/scenePlacements.ts).
   *
   * The player's Back nav lives OUTSIDE the content card and stays inline in the
   * player — it is not part of this in-card affordance surface.
   */
  import type { Output } from '@/types/scenario';
  import type { DecisionChoiceLayout } from '@/lib/presentation/presentationSettings';
  import type { GateResult } from '@/lib/runtime/playerRuntime';
  import type { PlayerExit } from '@/lib/playerLaunch';
  import { outcomePresentation, type OutcomePresentation } from '@/lib/outcomePresentation';
  import { isInputType } from './scene-editor/inputsLogic';
  import StandardInput from './StandardInput.svelte';
  import TerminalSummary from './TerminalSummary.svelte';

  /** An output paired with its live gate state (visibility / enabled / reason). */
  interface GatedOutput {
    output: Output;
    gate: GateResult;
  }

  interface Props {
    /** Discriminates the live player surface from the inert editor preview. */
    mode: 'play' | 'preview';

    // ── preview mode: the inert control list (plain, ungated outputs) ──────────
    controls?: Output[];

    // ── play mode: gated affordance data ──────────────────────────────────────
    inputOutputs?: GatedOutput[];
    buttonOutputs?: GatedOutput[];
    /**
     * The Scene's single `submit` Output when it has input fields plus exactly
     * one submit (else null). Then the input page is ONE form: every field and
     * one button labelled with this Output's label, submitted via `submitForm`.
     */
    formSubmit?: GatedOutput | null;

    // ── completion / passthrough ──────────────────────────────────────────────
    isComplete?: boolean;
    /** Resolved runtime presentation in play; node-local presentation in preview. */
    presentation?: OutcomePresentation | null;
    /** Bindable focus target for an in-play completion transition. */
    completionHeading?: HTMLHeadingElement;
    /** scenario.settings?.allowReplay !== false, resolved by the caller. */
    allowReplay?: boolean;
    /** Embedded/package hosts may own termination chrome instead of a site link. */
    showExit?: boolean;
    exit?: PlayerExit;
    canContinue?: boolean;
    /** Hides every routable standard exit while a host-owned surface is not final. */
    standardExitAvailable?: boolean;
    /** Fit all: the exit keeps its space, unseen, inert and hidden from readers. */
    exitReserved?: boolean;
    /** Applies only to unplaced Decision routing choices; every other exit stays after-content. */
    choicePlacement?: 'docked' | 'after-content';
    /** Browser-local live Player layout; inert authored previews keep the list. */
    choiceLayout?: DecisionChoiceLayout;

    // ── play mode: live handlers ──────────────────────────────────────────────
    advanceVia?: (output: Output) => void;
    submitInput?: (output: Output) => void;
    /** play: validate every field, capture them all, then route via `formSubmit`. */
    submitForm?: () => void;
    handleContinue?: () => void;
    handleRestart?: () => void;

    // ── play mode: bindable input-field state (owned by the player) ───────────
    inputDraft?: Record<string, string>;
    /** Parallel SET-valued draft for `multi` inputs (scalar draft can't hold it). */
    multiDraft?: Record<string, string[]>;
    inputError?: string | null;
    /** Locks participant-originated controls while preserving the readable surface. */
    interactionLocked?: boolean;
  }

  let {
    mode,
    controls = [],
    inputOutputs = [],
    buttonOutputs = [],
    formSubmit = null,
    isComplete = false,
    presentation = null,
    completionHeading = $bindable(),
    allowReplay = true,
    showExit = true,
    exit = {
      href: '/scenarios',
      label: 'Back to My scenarios',
      ariaLabel: 'Back to My scenarios',
    },
    canContinue = false,
    standardExitAvailable = true,
    exitReserved = false,
    choicePlacement = 'after-content',
    choiceLayout = 'list',
    advanceVia = () => {},
    submitInput = () => {},
    submitForm = () => {},
    handleContinue = () => {},
    handleRestart = () => {},
    inputDraft = $bindable({}),
    multiDraft = $bindable({}),
    inputError = $bindable(null),
    interactionLocked = false,
  }: Props = $props();

  const previewInputs = $derived(controls.filter((output) => isInputType(output.type)));
  const previewChoices = $derived(controls.filter((output) => !isInputType(output.type)));

  /**
   * Affordance-band surface (owner-approved canvas-continuity trial).
   *
   * The interactive affordance chain (input page → choice band → continue) sits
   * directly on the Scenario's authored canvas — PresentationCanvas paints
   * `bg-canvas` on the theme scope, and the band is a child of its track. So:
   *
   *   - after-content → paints NOTHING. The authored canvas shows through and
   *     the reading surface stays continuous (the band used to paint
   *     `bg-surface-2`, a LIGHTER app surface, which read as a gray enclosure
   *     around the choices — measured dark: rgba(39,39,42,.95) band over a
   *     rgb(9,9,11) canvas).
   *   - docked → OPAQUE in the authored canvas colour. A sticky band scrolls
   *     over live prose, so a translucent surface (the old `bg-surface-2/95` +
   *     `backdrop-blur-sm`) let that prose bleed through behind the choices.
   *     Opaque `bg-canvas` also makes the blur a no-op, so it goes. The canvas
   *     colour is the page background itself, so it reads as no box at all; the
   *     docked band draws NO hairlines (owner decision 2026-09-29: no visible
   *     band) — the outline choice buttons carry the edge on their own.
   *
   * This changes the BAND only — no global surface-2/theme token is touched, so
   * every other consumer of that token is unaffected. `--canvas` is a solid
   * colour by contract: `scenarioTheme.normalizeChannelTriple` accepts only an
   * "r g b" triple / #hex and fail-closed drops `url()`, `var()` and gradients,
   * so there is no supported authored image/gradient canvas for `bg-canvas` to
   * flatten. Padding, safe-area inset, sticky mechanics, and every per-button
   * class are unchanged.
   */
  const bandSurface = $derived(
    choicePlacement === 'docked' ? 'sticky bottom-0 z-10 mt-auto bg-canvas' : ''
  );
</script>

{#if mode === 'play'}
  <!-- Choices or Completion -->
  {#if isComplete}
    <!-- Runtime completion is decided by ScenarioPlayer. This shared component
         only renders the already-resolved semantic presentation + exit contract. -->
    <div class="mt-5 border-t border-border pt-8 sm:mt-10 sm:pt-10" data-completion-layout="ledger">
      <TerminalSummary
        presentation={presentation ?? outcomePresentation()}
        bind:headingRef={completionHeading}
      />
      <div
        class="mt-6 flex flex-col gap-2.5 empty:hidden sm:mt-7 sm:flex-row sm:flex-wrap sm:gap-3"
        data-completion-actions
      >
        {#if allowReplay}
          <button
            type="button"
            onclick={() => !interactionLocked && handleRestart()}
            disabled={interactionLocked}
            class="min-h-12 rounded-lg bg-accent-action px-5 py-2 text-[0.90625rem] font-semibold text-accent-action-fg transition-colors hover:brightness-105 focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-11"
          >
            Play again
          </button>
        {/if}
        {#if showExit}
          <a
            href={exit.href}
            aria-label={exit.ariaLabel}
            data-completion-exit
            class="inline-flex min-h-12 items-center justify-center rounded-lg border border-border-strong px-5 py-2 text-center text-[0.90625rem] font-semibold text-fg transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent sm:min-h-11"
          >
            {exit.label}
          </a>
        {/if}
      </div>
    </div>
  {:else if standardExitAvailable && formSubmit}
    <!-- Form page: the Scene's input fields plus exactly one `submit` Output.
       One form, one button carrying the submit Output's label. On submit every
       field is validated (fail-closed), all are captured, then the submit Output
       routes. Fields placed inline in the prose share the same drafts. -->
    <div
      class="px-4 py-3 sm:px-6 sm:py-4 border-t border-border"
      data-standard-affordance="input"
      inert={exitReserved || undefined}
      aria-hidden={exitReserved ? 'true' : undefined}
      data-slides-exit-reserved={exitReserved ? '' : undefined}
      style:visibility={exitReserved ? 'hidden' : undefined}
    >
      <form
        class="space-y-3"
        data-standard-form={formSubmit.output.id}
        onsubmit={(e) => {
          e.preventDefault();
          if (!interactionLocked && formSubmit.gate.enabled) submitForm();
        }}
      >
        {#each inputOutputs as { output, gate } (output.id)}
          <StandardInput
            mode="play"
            field
            {output}
            {gate}
            {interactionLocked}
            bind:inputDraft
            bind:multiDraft
            bind:inputError
          />
        {/each}
        <button
          type="submit"
          disabled={interactionLocked || !formSubmit.gate.enabled}
          class="w-full px-4 py-3 min-h-[44px] bg-accent text-accent-fg rounded-lg hover:bg-accent-strong active:bg-accent-strong transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {formSubmit.output.label || 'Submit'}
        </button>
        {#if !formSubmit.gate.enabled && formSubmit.gate.reason}
          <p class="text-xs text-fg-faint">🔒 {formSubmit.gate.reason}</p>
        {/if}
        {#if inputError}
          <p class="text-sm text-failure" role="alert">{inputError}</p>
        {/if}
      </form>
    </div>
  {:else if standardExitAvailable && inputOutputs.length > 0}
    <!-- Input page: text/number/enum/boolean field(s) + submit. On submit
       the value is validated (fail-closed) then captured into the var. -->
    <div
      class="px-4 py-3 sm:px-6 sm:py-4 border-t border-border"
      data-standard-affordance="input"
      inert={exitReserved || undefined}
      aria-hidden={exitReserved ? 'true' : undefined}
      data-slides-exit-reserved={exitReserved ? '' : undefined}
      style:visibility={exitReserved ? 'hidden' : undefined}
    >
      <div class="space-y-3">
        {#each inputOutputs as { output, gate } (output.id)}
          <StandardInput
            mode="play"
            {output}
            {gate}
            {submitInput}
            {interactionLocked}
            bind:inputDraft
            bind:multiDraft
            bind:inputError
          />
        {/each}
        {#if inputError}
          <p class="text-sm text-failure" role="alert">{inputError}</p>
        {/if}
      </div>
    </div>
  {:else if standardExitAvailable && buttonOutputs.length > 0}
    <!-- Choices (gated by edge logic — disabled choices show their reason). Docking
         applies only to this routing-choice branch. The sticky band remains in
         normal flow, so its full height is reserved instead of covering prose. -->
    <div
      class="px-4 py-3 sm:px-6 sm:py-4 {choicePlacement === 'docked'
        ? bandSurface
        : 'border-t border-border'}"
      style={choicePlacement === 'docked'
        ? 'padding-bottom:max(0.75rem, env(safe-area-inset-bottom))'
        : undefined}
      data-decision-choice-band={choicePlacement}
      inert={exitReserved || undefined}
      aria-hidden={exitReserved ? 'true' : undefined}
      data-slides-exit-reserved={exitReserved ? '' : undefined}
      style:visibility={exitReserved ? 'hidden' : undefined}
    >
      <div
        data-choice-layout={choiceLayout}
        class={choiceLayout === 'cards' ? 'choice-cards-grid grid' : 'flex flex-col'}
        style="gap:var(--cy-presentation-control-gap, 0.75rem)"
      >
        {#each buttonOutputs as { output, gate }, index (output.id)}
          <button
            onclick={() => !interactionLocked && advanceVia(output)}
            disabled={interactionLocked || !gate.enabled}
            data-standard-choice
            class="min-h-[44px] {choiceLayout === 'cards'
              ? 'min-w-0 '
              : ''}w-full rounded-lg border border-border-strong bg-transparent px-4 py-3 text-left transition-colors enabled:hover:border-accent enabled:hover:bg-accent/10 enabled:focus-visible:border-accent enabled:focus-visible:bg-accent/10 enabled:active:bg-accent/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            {#if choiceLayout === 'cards'}
              <span class="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  data-choice-number
                  class="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full border border-border-strong bg-surface-2 px-1 text-xs font-semibold text-fg-muted"
                  >{index + 1}</span
                >
                <span class="min-w-0 flex-1">
                  <span class="whitespace-normal text-fg [overflow-wrap:anywhere]"
                    >{output.label}</span
                  >
                  {#if !gate.enabled && gate.reason}
                    <span class="mt-0.5 block text-xs text-fg-faint [overflow-wrap:anywhere]"
                      >🔒 {gate.reason}</span
                    >
                  {/if}
                </span>
              </span>
            {:else}
              <span class="text-fg">{output.label}</span>
              {#if !gate.enabled && gate.reason}
                <span class="mt-0.5 block text-xs text-fg-faint">🔒 {gate.reason}</span>
              {/if}
            {/if}
          </button>
        {/each}
      </div>
    </div>
  {:else if standardExitAvailable && canContinue}
    <!-- Passthrough: no declared outputs, but an edge leads onward -->
    <div
      class="px-4 py-3 sm:px-6 sm:py-4 border-t border-border"
      data-standard-affordance="continue"
      inert={exitReserved || undefined}
      aria-hidden={exitReserved ? 'true' : undefined}
      data-slides-exit-reserved={exitReserved ? '' : undefined}
      style:visibility={exitReserved ? 'hidden' : undefined}
    >
      <button
        onclick={() => !interactionLocked && handleContinue()}
        disabled={interactionLocked}
        class="w-full px-4 py-3 min-h-[44px] bg-accent text-accent-fg rounded-lg hover:bg-accent-strong active:bg-accent-strong transition-colors font-medium disabled:cursor-not-allowed disabled:opacity-50"
      >
        Continue
      </button>
    </div>
  {/if}
{:else if presentation || controls.length}
  <!-- Preview is inert. A terminal summary is passed explicitly by PreviewPane
       only for an actual play-terminal Scene and is projected from node-local
       metadata alone; ranked scenario rules are never evaluated here. -->
  {#if presentation}
    <div class="mt-5 border-t border-border pt-4">
      <TerminalSummary {presentation} compact />
    </div>
  {/if}

  {#if previewInputs.length}
    <!-- Inputs are always after-content, even when Decision choices are docked. -->
    <div class="mt-5 flex flex-col" style="gap:var(--cy-presentation-control-gap, 0.75rem)">
      <div class="flex items-center gap-2 text-[11px] leading-none text-fg-faint">
        <span class="h-px flex-1 bg-border"></span>
        <span class="whitespace-nowrap">unplaced (renders at the end)</span>
        <span class="h-px flex-1 bg-border"></span>
      </div>
      {#each previewInputs as output (output.id)}
        <StandardInput mode="preview" {output} />
      {/each}
    </div>
  {/if}

  {#if previewChoices.length}
    <!-- These are only UNPLACED routing choices. Inline choices were removed
         upstream, so the authored placement knob cannot create duplicates. -->
    <div
      class="mt-5 flex flex-col border-t border-border pt-3 {choicePlacement === 'docked'
        ? `${bandSurface} px-3`
        : ''}"
      style={`gap:var(--cy-presentation-control-gap, 0.75rem)${choicePlacement === 'docked' ? ';padding-bottom:max(0.75rem, env(safe-area-inset-bottom))' : ''}`}
      data-decision-choice-band={choicePlacement}
    >
      <div class="flex items-center gap-2 text-[11px] leading-none text-fg-faint">
        <span class="h-px flex-1 bg-border"></span>
        <span class="whitespace-nowrap"
          >unplaced choice: {choicePlacement === 'docked'
            ? 'docks below'
            : 'renders at the end'}</span
        >
        <span class="h-px flex-1 bg-border"></span>
      </div>
      {#each previewChoices as output (output.id)}
        <button
          type="button"
          disabled
          class="min-h-[44px] w-full rounded-lg border border-border-strong bg-transparent px-4 py-2.5 text-left text-sm font-medium text-fg"
          >{output.label || 'Choice'}</button
        >
      {/each}
    </div>
  {/if}
{/if}

<style>
  .choice-cards-grid {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
  }
</style>
