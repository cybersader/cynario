<script lang="ts">
  /**
   * StandardInput — ONE player-input field (text / number / enum / multi /
   * boolean), the single-input unit shared by three sites:
   *
   *   • the affordance strip (StandardAffordances, play + preview) — one per
   *     declared input;
   *   • the INLINE placement slot (ScenarioPlayer + PreviewPane) — where a
   *     `[label](input:ID)` marker RELOCATES the input into the prose.
   *
   * Extracting it keeps the marker's placed input byte-for-byte the same field
   * as the strip: identical draft bindings (`inputDraft` / `multiDraft`), the
   * same validate→submit path, the same gate (disabled + reason). The two modes:
   *   • `mode: 'play'`    — the live `<form>`: fields bound to the drafts, submit
   *     gated by `gate.enabled`, the gate reason shown when blocked.
   *   • `mode: 'preview'` — the inert copy (every control disabled, no handler),
   *     matching the editor preview's reduced control look.
   * With `field` set (play), only the control renders: a Scene whose inputs share
   * one `submit` Output submits them together from a single form.
   *
   * The markup is copied verbatim from the two original sites in
   * StandardAffordances (already tokenized) — nothing is restyled here.
   */
  import type { Output } from '@/types/scenario';
  import type { GateResult } from '@/lib/runtime/playerRuntime';

  interface Props {
    /** Live form vs inert preview copy. */
    mode: 'play' | 'preview';
    /** The single input Output to render. */
    output: Output;
    /** Live gate (play): drives the disabled Submit (or, as a form `field`, the
     * read-only controls) + its reason. */
    gate?: GateResult;
    /** play: validate + capture this input, then route (owned by the caller). */
    submitInput?: (_output: Output) => void;
    /** play: shared scalar draft (text/number/enum/boolean), keyed by output id. */
    inputDraft?: Record<string, string>;
    /** play: shared SET-valued draft for `multi`, keyed by output id. */
    multiDraft?: Record<string, string[]>;
    /** play: shared validation error string. */
    inputError?: string | null;
    /**
     * play: show the shared `inputError` under this field. The affordance strip
     * shows it ONCE at the bottom (showError=false); a placed slot has no strip,
     * so it shows the error inline (showError=true).
     */
    showError?: boolean;
    /** Explicit participant lock; preview remains independently inert. */
    interactionLocked?: boolean;
    /**
     * play: render only this field's control(s) — no <form>, no per-field Submit.
     * Set when the Scene has exactly one `submit` Output, which then owns the
     * single form + button for every field.
     */
    field?: boolean;
  }

  let {
    mode,
    output,
    gate = { visible: true, enabled: true },
    submitInput = () => {},
    inputDraft = $bindable({}),
    multiDraft = $bindable({}),
    inputError = $bindable(null),
    showError = false,
    interactionLocked = false,
    field = false,
  }: Props = $props();

  // A form field whose own gate is 'disable' is read-only (fail closed): the
  // Scene's shared submit neither validates nor captures it. The per-field form
  // keeps its controls editable and disables only its own Submit, as before.
  const controlsDisabled = $derived(interactionLocked || (field && !gate.enabled));

  /** Toggle membership of `opt` in the `multi` output's selection set. */
  function toggleMulti(id: string, opt: string, checked: boolean) {
    const cur = multiDraft[id] ?? [];
    const next = checked ? [...cur.filter((o) => o !== opt), opt] : cur.filter((o) => o !== opt);
    multiDraft = { ...multiDraft, [id]: next };
    inputError = null;
  }
</script>

{#snippet fieldControls()}
  {#if output.label}
    <label for={`input-${output.id}`} class="block text-sm font-medium text-fg-muted">
      {output.label}
    </label>
  {/if}
  {#if output.type === 'enum'}
    <!-- enum: radio group over the declared options -->
    <div class="space-y-2" role="radiogroup" aria-labelledby={`input-${output.id}`}>
      {#each output.input?.options ?? [] as opt (opt)}
        <label
          class="flex items-center gap-3 px-4 py-3 min-h-[44px] bg-surface border border-border-strong rounded-lg cursor-pointer hover:border-accent"
        >
          <input
            type="radio"
            name={`input-${output.id}`}
            value={opt}
            checked={inputDraft[output.id] === opt}
            disabled={controlsDisabled}
            onchange={() => {
              inputDraft = { ...inputDraft, [output.id]: opt };
              inputError = null;
            }}
            class="h-4 w-4 text-accent focus:ring-accent"
          />
          <span class="text-fg">{opt}</span>
        </label>
      {/each}
    </div>
  {:else if output.type === 'multi'}
    <!-- multi: checkbox group over the declared options; toggles membership in
         the parallel multiDraft set (captured as a list) -->
    <div class="space-y-2" role="group" aria-labelledby={`input-${output.id}`}>
      {#each output.input?.options ?? [] as opt (opt)}
        <label
          class="flex items-center gap-3 px-4 py-3 min-h-[44px] bg-surface border border-border-strong rounded-lg cursor-pointer hover:border-accent"
        >
          <input
            type="checkbox"
            name={`input-${output.id}`}
            value={opt}
            checked={(multiDraft[output.id] ?? []).includes(opt)}
            disabled={controlsDisabled}
            onchange={(e) => toggleMulti(output.id, opt, (e.target as HTMLInputElement).checked)}
            class="h-4 w-4 text-accent focus:ring-accent"
          />
          <span class="text-fg">{opt}</span>
        </label>
      {/each}
    </div>
  {:else if output.type === 'boolean'}
    <!-- boolean: a single checkbox; draft tracks 'true'/'false' -->
    <label
      class="flex items-center gap-3 px-4 py-3 min-h-[44px] bg-surface border border-border-strong rounded-lg cursor-pointer hover:border-accent"
    >
      <input
        id={`input-${output.id}`}
        type="checkbox"
        checked={inputDraft[output.id] === 'true'}
        disabled={controlsDisabled}
        onchange={(e) => {
          inputDraft = {
            ...inputDraft,
            [output.id]: (e.target as HTMLInputElement).checked ? 'true' : 'false',
          };
          inputError = null;
        }}
        class="h-4 w-4 text-accent focus:ring-accent"
      />
      <span class="text-fg">{output.input?.placeholder || output.label || 'Yes'}</span>
    </label>
  {:else}
    <input
      id={`input-${output.id}`}
      type={output.type === 'number' ? 'number' : 'text'}
      inputmode={output.type === 'number' ? 'decimal' : undefined}
      min={output.input?.min}
      max={output.input?.max}
      placeholder={output.input?.placeholder ?? ''}
      value={inputDraft[output.id] ?? ''}
      disabled={controlsDisabled}
      oninput={(e) => {
        inputDraft = {
          ...inputDraft,
          [output.id]: (e.target as HTMLInputElement).value,
        };
        inputError = null;
      }}
      class="w-full px-4 py-3 min-h-[44px] bg-surface border border-border-strong rounded-lg text-fg focus:outline-none focus:ring-2 focus:ring-accent"
    />
  {/if}
{/snippet}

{#if mode === 'play' && field}
  <!-- field only: one control of a multi-field form. The Scene's single
       `submit` Output owns the form + button (StandardAffordances), so this
       renders no <form> and no per-field Submit. -->
  <div class="space-y-2" data-form-field={output.id}>
    {@render fieldControls()}
    {#if !gate.enabled && gate.reason}
      <p class="text-xs text-fg-faint">🔒 {gate.reason}</p>
    {/if}
    {#if showError && inputError}
      <p class="text-sm text-failure" role="alert">{inputError}</p>
    {/if}
  </div>
{:else if mode === 'play'}
  <form
    class="space-y-2"
    onsubmit={(e) => {
      e.preventDefault();
      if (!interactionLocked && gate.enabled) submitInput(output);
    }}
  >
    {@render fieldControls()}
    <button
      type="submit"
      disabled={interactionLocked || !gate.enabled}
      class="w-full px-4 py-3 min-h-[44px] bg-accent text-accent-fg rounded-lg hover:bg-accent-strong active:bg-accent-strong transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed"
    >
      Submit
    </button>
    {#if !gate.enabled && gate.reason}
      <p class="text-xs text-fg-faint">🔒 {gate.reason}</p>
    {/if}
    {#if showError && inputError}
      <p class="text-sm text-failure" role="alert">{inputError}</p>
    {/if}
  </form>
{:else}
  <!-- preview: inert single control (disabled, no handler) -->
  {#if output.type === 'text' || output.type === 'number'}
    <input
      type={output.type}
      disabled
      placeholder={output.input?.placeholder ?? output.label ?? ''}
      class="w-full rounded-lg border border-border-strong bg-inset px-3 py-2 text-sm text-fg-muted"
    />
  {:else if output.type === 'enum'}
    <!-- enum: radio group over the declared options (matches the player) -->
    <div class="flex flex-col gap-2" role="radiogroup" aria-label={output.label || 'Choice'}>
      {#if output.label}<span class="text-sm font-medium text-fg-muted">{output.label}</span>{/if}
      {#each output.input?.options ?? [] as opt (opt)}
        <label
          class="flex items-center gap-3 rounded-lg border border-border-strong bg-surface px-4 py-2.5 text-sm text-fg"
        >
          <input type="radio" disabled name={`preview-${output.id}`} value={opt} class="h-4 w-4" />
          {opt}
        </label>
      {/each}
    </div>
  {:else if output.type === 'multi'}
    <!-- multi: inert checkbox group over the declared options (matches the player) -->
    <div class="flex flex-col gap-2" role="group" aria-label={output.label || 'Select many'}>
      {#if output.label}<span class="text-sm font-medium text-fg-muted">{output.label}</span>{/if}
      {#each output.input?.options ?? [] as opt (opt)}
        <label
          class="flex items-center gap-3 rounded-lg border border-border-strong bg-surface px-4 py-2.5 text-sm text-fg"
        >
          <input
            type="checkbox"
            disabled
            name={`preview-${output.id}`}
            value={opt}
            class="h-4 w-4"
          />
          {opt}
        </label>
      {/each}
    </div>
  {:else if output.type === 'boolean'}
    <!-- boolean: single checkbox seeded from input.default (matches the player) -->
    <label
      class="flex items-center gap-3 rounded-lg border border-border-strong bg-surface px-4 py-2.5 text-sm text-fg"
    >
      <input type="checkbox" disabled checked={output.input?.default ?? false} class="h-4 w-4" />
      {output.input?.placeholder || output.label || 'Yes'}
    </label>
  {:else}
    <button
      type="button"
      disabled
      class="w-full rounded-lg border border-border-strong bg-surface px-4 py-2.5 text-left text-sm font-medium text-fg shadow-sm"
      >{output.label || 'Choice'}</button
    >
  {/if}
{/if}
