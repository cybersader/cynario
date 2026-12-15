<script lang="ts">
  // The logic-block builder — the right-panel "node config" (R1.5, styled to the
  // approved 3-editor-synthesis mockup). It emits engine-correct INLINE SOURCE
  // for one of three common logic blocks and drops it at the caret via
  // `oninsert`:
  //
  //   • Show a value    → a binding              `{{ score }}` / `{% $score %}`
  //   • Show text when… → single-var truthiness  `{% if danger %}…{% endif %}`
  //   • Format a value  → a filtered binding      `{{ score | round }}` /
  //                                                 `{% round($score) %}`
  //
  // Deliberately thin: the conditional is SINGLE-VARIABLE truthiness only — the
  // engine reads the whole token as one var name, so `a > b` is impossible inline.
  // A complex condition is authored as a named COMPUTED variable and PICKED here
  // (the picker lists computed values alongside plain variables, ∑-marked). Owner
  // model: GUI is the default, raw is the per-block escape hatch (the Raw switch
  // shows / edits the emitted source directly). EMISSION IS LOCKED — this file
  // only re-skins the surface (panel-head kind chip, kind cards, LogicPicker
  // with type badges, designed Raw switch, prominent Insert).
  import type { ScenarioVariable, ComputedValue } from '@/types/scenario';
  import {
    LogicPicker,
    Switch,
    variablePickerOptions,
    newComputedOption,
    NEW_COMPUTED_ACTION,
    type PickerOption,
  } from '@/lib/ui';
  import { type EngineCapabilities, FILTER_NAMES, conditionalBlock } from './markupCapabilities';
  import type { LogicBlockEdit, LogicBlockSave } from './logicChips';
  import ComputedEditor from './ComputedEditor.svelte';

  type Kind = 'value' | 'when' | 'format';

  let {
    kind = 'value',
    selectableKind = false,
    rawMode = false,
    edit = undefined,
    variables = [],
    computed = [],
    caps,
    oninsert,
    onsave,
    oncancel,
    onnavigate,
  }: {
    /** Which logic block this builder starts on (from the chosen Insert preset). */
    kind?: Kind;
    /** "Logic block builder…" entry: let the author switch kind in-panel. */
    selectableKind?: boolean;
    /** Open straight into the raw escape hatch (the "Raw" entry). */
    rawMode?: boolean;
    /**
     * R2 chip-click EDIT mode: pre-fill from the parsed token; Save emits an
     * `onsave` payload the host rewrites the token's span with (kind locked —
     * the clicked block is what's being edited). Absent = insert-at-caret.
     */
    edit?: LogicBlockEdit;
    variables?: ScenarioVariable[];
    /** Computed variables — pickable as a single-var condition / value. */
    computed?: ComputedValue[];
    caps: EngineCapabilities;
    /** Emit engine-correct inline source at the caret (`$|` = caret stop). */
    oninsert: (_snippet: string) => void;
    /** Edit mode's Save — the host replaces the token's source range. */
    onsave?: (_save: LogicBlockSave) => void;
    oncancel: () => void;
    /** R3: a References row in the in-panel definition editor — go to that Scene. */
    onnavigate?: (_sceneId: string) => void;
  } = $props();

  let curKind = $state<Kind>(edit?.kind ?? kind);
  let varId = $state(edit?.varId ?? '');
  let filter = $state(edit?.filter ?? '');
  let withElse = $state(edit?.withElse ?? false);
  let raw = $state(rawMode);
  let rawText = $state('');

  // The computed DEFINITION editor rides IN-PANEL (create or edit-by-name), so
  // the half-built logic block survives: on save the new/edited computed is
  // auto-picked back into this picker (create → save → auto-pick).
  let defEditor = $state<false | { id: string | null }>(false);

  // "Format a value" needs the engine to support filters; if it doesn't (Markdoc),
  // fold the format kind back to a plain value so we never emit a non-rendering
  // filter pipe.
  const effectiveKind = $derived(curKind === 'format' && !caps.filters ? 'value' : curKind);

  // The GUI-built source, WITH a `$|` caret marker where the author keeps typing.
  const emitted = $derived.by(() => {
    const name = varId || '…';
    if (effectiveKind === 'when') return conditionalBlock(caps, name, withElse);
    if (effectiveKind === 'format') return caps.filteredBinding(name, filter);
    return caps.binding(name); // value
  });
  // The same source for display (seeds the Raw textarea) — caret marker stripped.
  const display = $derived(emitted.replace('$|', ''));

  // The author must pick a variable before inserting from the GUI (raw is free-form).
  const canInsert = $derived(raw ? rawText.trim() !== '' : varId !== '');

  // Plain-language summary for GUI mode. Raw `{{ }}`/`{% %}` is meaningless to a
  // non-coder, so it's HIDDEN unless the Raw escape hatch is on — the GUI explains
  // what the block does in words instead of showing syntax.
  const picked = $derived([...variables, ...computed].find((v) => v.id === varId));
  const vname = $derived(picked?.label || picked?.id || '');
  // "is true" only reads right for an on/off pick (boolean variable or a
  // computed typed on/off) — a number/text pick gets no suffix.
  const pickedBoolean = $derived(picked?.type === 'boolean');
  const noVars = $derived(variables.length === 0 && computed.length === 0 && !edit);
  const plain = $derived.by(() => {
    if (!varId) {
      if (effectiveKind === 'when') return 'Shows this text only when a variable is on.';
      if (effectiveKind === 'format') return 'Shows a formatted value.';
      return "Shows a variable's value in the text.";
    }
    if (effectiveKind === 'when') return `Shows this text only when “${vname}” is on.`;
    if (effectiveKind === 'format') return `Shows “${vname}”${filter ? ` (${filter})` : ''}.`;
    return `Shows the value of “${vname}”.`;
  });

  // What Raw shows in EDIT mode: the clicked token's replacement source ONLY —
  // per-tag chips mean an if-pair's chip is its OPEN tag, and the raw save
  // replaces exactly that span (never the whole skeleton over the pair).
  const editRawSeed = $derived.by(() => {
    const name = varId || '…';
    if (effectiveKind === 'when') return caps.ifOpen(name);
    if (effectiveKind === 'format') return caps.filteredBinding(name, filter);
    return caps.binding(name);
  });

  // Flipping the Raw switch ON seeds the textarea from the current GUI source.
  let prevRaw = rawMode;
  $effect(() => {
    if (raw && !prevRaw) rawText = edit ? editRawSeed : display;
    prevRaw = raw;
  });

  function doInsert() {
    if (!canInsert) return;
    if (edit && onsave) {
      // Edit mode: hand the STATE up — the host verifies the token against the
      // live doc and rewrites its span (structure-aware for if-pairs).
      onsave({ kind: effectiveKind, varId, filter, withElse, raw: raw ? rawText : undefined });
      return;
    }
    oninsert(raw ? rawText : emitted);
  }

  const KIND_LABEL: Record<Kind, string> = {
    value: 'Show a value',
    when: 'Conditional text',
    format: 'Format a value',
  };
  // Panel-head kind chip — the mockup's `.chip` marker (mono, tinted by kind).
  const KIND_CHIP: Record<Kind, { glyph: string; cls: string }> = {
    value: { glyph: '{{ }}', cls: 'border-info/30 bg-info/10 text-info' },
    when: { glyph: 'if', cls: 'border-warning/30 bg-warning/10 text-warning' },
    format: { glyph: '|', cls: 'border-info/30 bg-info/10 text-info' },
  };

  // Kind cards ("Logic block builder…" entry) — label + a PLAIN gloss of what
  // the author gets (progressive disclosure: the engine-true snippet rides the
  // card's hover title only, and still shows in Raw + the plain summary line).
  const kindDefs = $derived.by(() => {
    const defs: { id: Kind; label: string; gloss: string; code: string }[] = [
      {
        id: 'value',
        label: 'Show a value',
        gloss: 'Put a live number or text in the scene',
        code: caps.binding('score'),
      },
      {
        id: 'when',
        label: 'Show text when…',
        gloss: 'Show this text only when something is on',
        code: caps.ifOpen('…'),
      },
    ];
    if (caps.filters)
      defs.push({
        id: 'format',
        label: 'Format a value',
        gloss: 'Show a value rounded, uppercased…',
        code: caps.filteredBinding('score', 'round'),
      });
    return defs;
  });

  // Variable/computed options + the opt-in "+ New computed variable" action row
  // (the R1.5 dead-end: complex conditions are authored as a NAMED computed and
  // picked here — this row is where that path starts). An edited token may
  // reference a name that is not (or no longer) declared — surface it as a
  // pickable row so the prefill is visible instead of a blank trigger.
  const varOptions = $derived<PickerOption[]>([
    ...(edit && edit.varId && ![...variables, ...computed].some((v) => v.id === edit.varId)
      ? [{ value: edit.varId, label: edit.varId, mono: true } satisfies PickerOption]
      : []),
    ...variablePickerOptions(variables, computed),
    newComputedOption(computed.length > 0),
  ]);
  const pickedComputed = $derived(computed.find((c) => c.id === varId));
  const filterOptions = $derived<PickerOption[]>([
    { value: '', label: 'no filter' },
    ...FILTER_NAMES.map((f) => ({ value: f, label: f, mono: true })),
  ]);

  const lbl = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-fg-faint';
</script>

<!-- panel-head, kind chip + title + close (the mockup's n8n node-config header) -->
<div class="flex min-h-0 flex-1 flex-col">
  {#if defEditor}
    <!-- In-panel computed DEFINITION editor (create / edit the one definition).
         The logic-block draft stays alive underneath; saving auto-picks the
         computed back into the originating picker. -->
    <ComputedEditor
      embedded
      id={defEditor.id}
      onsaved={(newId) => {
        varId = newId;
        defEditor = false;
      }}
      oncancel={() => (defEditor = false)}
      onnavigate={(sceneId) => {
        // Leaving for another Scene closes the definition editor intentionally
        // (the floating host's pattern) before the host switches Scenes.
        defEditor = false;
        onnavigate?.(sceneId);
      }}
    />
  {:else}
    <div class="flex flex-none items-center gap-2 border-b border-border px-4 py-2.5">
      <span
        class="inline-flex flex-none items-center rounded-md border px-1.5 py-px font-mono text-[11px] leading-[1.55] {KIND_CHIP[
          effectiveKind
        ].cls}"
        aria-hidden="true">{KIND_CHIP[effectiveKind].glyph}</span
      >
      <p class="truncate text-[13px] font-medium text-fg">
        {edit ? 'Edit logic block' : 'Logic block'}: {KIND_LABEL[effectiveKind]}
      </p>
      <button
        type="button"
        onclick={oncancel}
        class="ml-auto flex-none rounded-md p-1 text-fg-faint transition-colors hover:text-fg"
        title="Close"
        aria-label="Close logic block builder"
      >
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>

    <!-- panel-body -->
    <div class="flex min-h-0 flex-1 flex-col gap-[18px] overflow-y-auto px-4 py-4">
      <!-- kind cards + the per-block Raw escape hatch -->
      <div class="flex items-start justify-between gap-4">
        {#if selectableKind && !raw}
          <div class="flex min-w-0 flex-1 flex-col gap-1.5">
            <span class={lbl}>Kind</span>
            <div class="flex flex-col gap-1" role="group" aria-label="Logic block kind">
              {#each kindDefs as k (k.id)}
                <button
                  type="button"
                  aria-pressed={curKind === k.id}
                  onclick={() => (curKind = k.id)}
                  title={k.code}
                  class="flex flex-col items-start gap-0.5 rounded-lg border px-2.5 py-1.5 text-left transition-colors {curKind ===
                  k.id
                    ? 'border-accent/60 bg-accent/10'
                    : 'border-border bg-inset/60 hover:border-border-strong hover:bg-inset'}"
                >
                  <span
                    class="text-[12px] font-medium {curKind === k.id ? 'text-fg' : 'text-fg-muted'}"
                    >{k.label}</span
                  >
                  <span class="min-w-0 text-[11px] leading-snug text-fg-faint">{k.gloss}</span>
                </button>
              {/each}
            </div>
          </div>
        {/if}
        <div
          class="ml-auto flex flex-none flex-col items-end gap-1.5"
          title="Show and edit this block's source directly"
        >
          <span class={lbl}>Raw</span>
          <Switch bind:checked={raw} aria-label="Edit the raw source of this logic block" />
        </div>
      </div>

      {#if !raw}
        <!-- variable / computed picker (single-var truthiness / value) -->
        <div class="flex flex-col gap-2">
          <span class={lbl}>
            {effectiveKind === 'when'
              ? 'Show this content when'
              : effectiveKind === 'format'
                ? 'Format the value of'
                : 'Show the value of'}
          </span>
          {#if noVars}
            <p class="text-[11.5px] leading-relaxed text-fg-faint">
              No variables yet. Add one in the Variables panel to show or test it.
            </p>
            <button
              type="button"
              onclick={() => (defEditor = { id: null })}
              class="inline-flex items-center gap-1.5 self-start rounded-md py-0.5 text-[11.5px] font-medium text-fg-muted transition-colors hover:text-accent"
            >
              <svg
                class="h-3 w-3"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
              </svg>
              New computed variable
            </button>
          {:else}
            <div class="flex items-center gap-2">
              <LogicPicker
                class="min-w-0 flex-1"
                value={varId}
                options={varOptions}
                placeholder="pick a variable…"
                ariaLabel="Variable or computed"
                onchange={(v) => (varId = v)}
                onaction={(key) => {
                  if (key === NEW_COMPUTED_ACTION) defEditor = { id: null };
                }}
              />
              {#if effectiveKind === 'when' && pickedBoolean}
                <span class="flex-none font-mono text-[12px] text-fg-faint">is true</span>
              {/if}
              {#if effectiveKind === 'format'}
                <LogicPicker
                  class="w-32 flex-none"
                  value={filter}
                  options={filterOptions}
                  ariaLabel="Filter"
                  align="right"
                  onchange={(v) => (filter = v)}
                />
              {/if}
            </div>
            <p class="text-[11px] leading-relaxed text-fg-faint">{plain}</p>
            {#if pickedComputed}
              <!-- edit-once-use-everywhere: the name is picked here; the ONE
                 definition it points at opens for editing in-panel. -->
              <button
                type="button"
                onclick={() => (defEditor = { id: pickedComputed.id })}
                class="inline-flex items-center gap-1.5 self-start text-[11.5px] font-medium text-fg-muted transition-colors hover:text-accent"
                title="Edit the definition every reference shares"
              >
                <span
                  class="rounded border border-warning/30 bg-warning/10 px-1 font-mono text-[10px] leading-[1.5] text-warning"
                  aria-hidden="true">∑</span
                >
                Edit definition
              </button>
            {/if}
          {/if}
        </div>

        {#if effectiveKind === 'when'}
          <div class="flex items-center justify-between gap-3">
            <span class="min-w-0 text-[12px] text-fg-muted"
              >{vname
                ? `Also show different text when “${vname}” is off`
                : 'Also show different text when it’s off'}</span
            >
            <Switch bind:checked={withElse} aria-label="Else branch" />
          </div>
        {/if}
      {:else}
        <!-- Raw — the per-block escape hatch, inserted exactly as written -->
        <div class="flex flex-col gap-2">
          <span class={lbl}>Source</span>
          <textarea
            bind:value={rawText}
            rows="3"
            spellcheck="false"
            class="w-full resize-y rounded-md border border-border bg-inset px-2.5 py-2 font-mono text-[12.5px] text-fg focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15"
            aria-label="Raw logic block source"
          ></textarea>
          <p class="text-[11px] text-fg-faint">
            {edit
              ? 'Replaces this block’s source exactly as written.'
              : 'Inserted exactly as written.'}
          </p>
        </div>
      {/if}
    </div>

    <!-- footer, the prominent insert -->
    <div class="flex-none border-t border-border px-4 py-3">
      <button
        type="button"
        onclick={doInsert}
        disabled={!canInsert}
        class="w-full rounded-lg bg-accent px-3 py-2 text-[13px] font-semibold text-accent-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >{edit ? 'Save logic block' : 'Insert logic block'}</button
      >
    </div>
  {/if}
</div>
