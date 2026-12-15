<script lang="ts">
  // Computed-variable definition editor — the ONE place a named logic block is
  // authored (edit-once-use-everywhere: markup and pickers only ever REFERENCE
  // it by name; complex conditions live HERE, never inline). A designed panel
  // in the InlineLogicBlockBuilder / InspectPreview family: panel-head with the
  // ∑ chip, a buffered body (name, type, definition), and a prominent Save.
  //
  //   • on/off definition  → ConditionBuilder (the ALL/ANY group box)
  //   • number/text        → FormulaField (free-text formula → validated AST)
  //   • raw escape hatch   → ConditionBuilder's own "Edit as JSON"
  //
  // Chaining is declaration-ordered: the definition may reference variables and
  // any computed value declared BEFORE this one (buildContext layers computed
  // in declared order — a forward reference would silently be undefined).
  //
  // A References section lists every place the name is used (the scanner),
  // grouped by Scene, clickable to navigate. Saves go through the store's
  // undo-safe computed mutations; a rename rewrites all references as one
  // undoable operation.
  import type { ComputedValue, VarType } from '@/types/scenario';
  import type { LogicNode } from '@/lib/logic/types';
  import {
    currentScenario,
    addComputed,
    updateComputed,
    removeComputed,
    renameComputed,
  } from '@/stores/scenarioStore';
  import { startTransaction, commitTransaction } from '@/stores/historyStore';
  import { toIdentifier, validateStateId } from '@/lib/logic/identifiers';
  import {
    findReferences,
    usageScope,
    type StateReference,
    type ReferenceKind,
  } from '@/lib/logic/references';
  import { LogicPicker, type PickerOption } from '@/lib/ui';
  import ConditionBuilder from '@/components/ConditionBuilder.svelte';
  import FormulaField from '@/components/FormulaField.svelte';

  let {
    id = null,
    seedName = '',
    embedded = false,
    onsaved,
    oncancel,
    onnavigate,
  }: {
    /** Existing computed id to edit; null = create a new one. */
    id?: string | null;
    /** Pre-seeded name for a new computed (sanitized on arrival). */
    seedName?: string;
    /** Hosted inside another panel (back chevron instead of close). */
    embedded?: boolean;
    /** Save committed to the store — receives the (possibly renamed) id. */
    onsaved: (_id: string) => void;
    oncancel: () => void;
    /** A reference row was clicked — navigate to that Scene. */
    onnavigate?: (_sceneId: string) => void;
  } = $props();

  const scenario = $derived($currentScenario);
  const variables = $derived(scenario?.variables ?? []);
  const computedList = $derived(scenario?.computed ?? []);
  const existing = $derived(id ? computedList.find((c) => c.id === id) : undefined);

  // Chaining stays declaration-ordered: only EARLIER computed are referenceable
  // from this definition (a new one is appended, so all existing qualify).
  const chainable = $derived.by<ComputedValue[]>(() => {
    if (!id) return computedList;
    const idx = computedList.findIndex((c) => c.id === id);
    return idx === -1 ? computedList : computedList.slice(0, idx);
  });

  // ── buffered draft (committed on Save, one undo step) ──────────────────────
  let name = $state('');
  let type = $state<VarType>('boolean');
  let expr = $state<LogicNode | undefined>(undefined);
  let confirmDelete = $state(false);

  let lastKey: string | undefined;
  $effect(() => {
    const key = id ?? '__new__';
    if (key === lastKey) return;
    lastKey = key;
    const cur = id ? ($currentScenario?.computed ?? []).find((c) => c.id === id) : undefined;
    name = cur?.id ?? (seedName ? toIdentifier(seedName) : '');
    type = cur?.type ?? 'boolean';
    expr = cur ? (structuredClone(cur.expr) as LogicNode) : undefined;
    confirmDelete = false;
  });

  const nameError = $derived.by(() => {
    if (!scenario) return null;
    if (name === '') return null; // empty shows as "not savable", not as an error
    return validateStateId(name, scenario, id ?? undefined);
  });
  const canSave = $derived(name !== '' && nameError === null && expr !== undefined && !!scenario);

  // ── references (find-usages) — live, for the entry being edited ────────────
  const refs = $derived<StateReference[]>(id && scenario ? findReferences(scenario, id) : []);
  const scope = $derived(usageScope(refs));
  const sceneTitle = (sceneId: string): string =>
    scenario?.nodes.find((n) => n.id === sceneId)?.data.title || 'Untitled Scene';
  const scopeLine = $derived.by(() => {
    if (!id) return '';
    if (scope.kind === 'unused') return 'No references yet';
    if (scope.kind === 'scene') return `Applies to one scene: “${sceneTitle(scope.sceneId)}”`;
    return 'Applies to this scenario';
  });
  const refGroups = $derived.by(() => {
    const groups = new Map<string, { label: string; sceneId?: string; items: StateReference[] }>();
    for (const r of refs) {
      const key = r.sceneId ?? '__scenario__';
      let g = groups.get(key);
      if (!g) {
        g = r.sceneId
          ? { label: sceneTitle(r.sceneId), sceneId: r.sceneId, items: [] }
          : { label: 'Scenario level', items: [] };
        groups.set(key, g);
      }
      g.items.push(r);
    }
    return [...groups.values()];
  });

  const KIND_LABEL: Record<ReferenceKind, string> = {
    markup: 'markup',
    guard: 'if',
    visibility: 'show-if',
    onChoice: 'does',
    onEnter: 'arrive',
    onExit: 'leave',
    display: 'binds',
    input: 'input',
    computed: '∑ expr',
    segment: 'segment',
    outcomeRule: 'outcome',
    variableInitial: 'initial',
  };
  // The chips are terse by design — the hover title (the one sanctioned help
  // channel) says what each reference kind means in plain words.
  const KIND_TITLE: Record<ReferenceKind, string> = {
    markup: 'Used in the Scene text',
    guard: "Used in a choice's IF condition",
    visibility: 'Controls when a choice is shown',
    onChoice: 'Changed when a choice is taken',
    onEnter: 'Changed when the Scene is entered',
    onExit: 'Changed when the Scene is left',
    display: 'Bound to an on-screen value',
    input: 'Filled by a player input',
    computed: "Used inside another computed variable's definition",
    segment: 'Used in a segment definition',
    outcomeRule: 'Used in an outcome rule',
    variableInitial: "Used in a variable's initial value",
  };

  const TYPE_OPTS: PickerOption[] = [
    { value: 'boolean', label: 'on / off', detail: 'a condition' },
    { value: 'number', label: 'number', detail: 'a calculated value' },
    { value: 'string', label: 'text', detail: 'a built text value' },
  ];
  // Preserve a legacy enum/list type on an existing entry instead of hiding it.
  const typeOptions = $derived<PickerOption[]>(
    TYPE_OPTS.some((t) => t.value === type)
      ? TYPE_OPTS
      : [...TYPE_OPTS, { value: type, label: type }]
  );

  // Switching the definition KIND (on/off = condition AST ↔ number/text =
  // formula) resets the definition — a stale expr of the other kind must not
  // stay savable. Same-kind switches (number ↔ text) are lossless.
  const kindOf = (t: VarType) => (t === 'boolean' ? 'cond' : 'value');
  function setType(next: VarType): void {
    if (kindOf(next) !== kindOf(type)) expr = undefined;
    type = next;
  }

  function save(): void {
    if (!canSave || expr === undefined) return;
    if (!id) {
      const created = addComputed({ id: name, label: name, type, expr });
      onsaved(created.id);
      return;
    }
    const renaming = name !== id;
    const cur = existing;
    const patching =
      !!cur && (type !== cur.type || JSON.stringify(expr) !== JSON.stringify(cur.expr));
    if (renaming && patching) startTransaction('Edit computed variable');
    let finalId = id;
    if (renaming && renameComputed(id, name)) finalId = name;
    if (patching) updateComputed(finalId, { type, expr });
    if (renaming && patching) commitTransaction();
    onsaved(finalId);
  }

  function doDelete(): void {
    if (!id) return;
    if (!confirmDelete) {
      confirmDelete = true;
      return;
    }
    removeComputed(id);
    oncancel();
  }

  const lbl = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-fg-faint';
</script>

<div class="flex min-h-0 flex-1 flex-col">
  <!-- panel-head, ∑ chip + title + back/close (the builder family header) -->
  <div class="flex flex-none items-center gap-2 border-b border-border px-4 py-2.5">
    {#if embedded}
      <button
        type="button"
        onclick={oncancel}
        class="-ml-1 flex-none rounded-md p-1 text-fg-faint transition-colors hover:text-fg"
        title="Back"
        aria-label="Back to the logic block"
      >
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" />
        </svg>
      </button>
    {/if}
    <span
      class="inline-flex flex-none items-center rounded-md border border-warning/30 bg-warning/10 px-1.5 py-px font-mono text-[11px] leading-[1.55] text-warning"
      aria-hidden="true">∑</span
    >
    <p class="truncate text-[13px] font-medium text-fg">
      {id ? 'Computed variable' : 'New computed variable'}
    </p>
    {#if !embedded}
      <button
        type="button"
        onclick={oncancel}
        class="ml-auto flex-none rounded-md p-1 text-fg-faint transition-colors hover:text-fg"
        title="Close"
        aria-label="Close computed variable editor"
      >
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    {/if}
  </div>

  <!-- panel-body -->
  <div class="flex min-h-0 flex-1 flex-col gap-[18px] overflow-y-auto px-4 py-4">
    <!-- name, the reference token -->
    <div class="flex flex-col gap-1.5">
      <label class={lbl} for="computed-name">Name</label>
      <input
        id="computed-name"
        type="text"
        value={name}
        oninput={(e) => (name = toIdentifier(e.currentTarget.value))}
        placeholder="my_condition"
        spellcheck="false"
        autocomplete="off"
        autocapitalize="off"
        aria-label="Computed variable name"
        aria-invalid={nameError ? 'true' : 'false'}
        class="w-full rounded-md border bg-inset px-2 py-1 font-mono text-[12.5px] text-fg focus:outline-none focus:ring-[3px] {nameError
          ? 'border-failure focus:ring-failure/15'
          : 'border-border hover:border-border-strong focus:border-accent focus:ring-accent/15'}"
      />
      {#if nameError}
        <p class="text-[11px] leading-tight text-failure">{nameError}</p>
      {:else if id && name !== id && refs.length > 0}
        <p class="text-[11px] leading-relaxed text-fg-faint">
          Renaming updates {refs.length} reference{refs.length === 1 ? '' : 's'} across the scenario.
        </p>
      {/if}
    </div>

    <!-- type -->
    <div class="flex flex-col gap-1.5">
      <span class={lbl}>Type</span>
      <LogicPicker
        class="w-full"
        value={type}
        options={typeOptions}
        ariaLabel="Computed variable type"
        onchange={(v) => setType(v as VarType)}
      />
    </div>

    <!-- definition — the ONE place the logic lives -->
    <div class="flex flex-col gap-2">
      <span class={lbl}>{type === 'boolean' ? 'Is on when' : 'Value'}</span>
      {#key `${id ?? '__new__'}:${type === 'boolean' ? 'cond' : 'value'}`}
        {#if type === 'boolean'}
          <ConditionBuilder
            value={expr}
            {variables}
            computed={chainable}
            onchange={(next) => (expr = next)}
          />
        {:else}
          <FormulaField
            value={expr}
            {variables}
            computed={chainable}
            numeric={type === 'number'}
            placeholder={type === 'number' ? 'e.g. score * 2' : 'e.g. upper(name)'}
            ariaLabel="Computed value formula"
            onchange={(next) => (expr = next)}
          />
        {/if}
      {/key}
    </div>

    <!-- references — everywhere this name is used (find-usages) -->
    {#if id}
      <div class="flex flex-col gap-2 border-t border-border pt-3">
        <div class="flex items-center gap-2">
          <span class={lbl}>References</span>
          <span class="text-[11px] tabular-nums text-fg-faint">{refs.length}</span>
        </div>
        <p class="text-[11px] leading-relaxed text-fg-faint">{scopeLine}</p>
        {#if refs.length > 0}
          {#each refGroups as g (g.sceneId ?? '__scenario__')}
            <div class="flex flex-col">
              <span class="pb-1 text-[11px] font-medium text-fg-muted">{g.label}</span>
              {#each g.items as r, ri (ri)}
                <button
                  type="button"
                  disabled={!g.sceneId || !onnavigate}
                  onclick={() => g.sceneId && onnavigate?.(g.sceneId)}
                  class="group flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors {g.sceneId &&
                  onnavigate
                    ? 'hover:bg-inset'
                    : 'cursor-default'}"
                  title={g.sceneId && onnavigate ? `Open “${g.label}”` : undefined}
                >
                  <span
                    class="flex-none rounded bg-surface-2 px-1.5 py-px text-[9.5px] font-semibold uppercase tracking-wide text-fg-muted"
                    title={KIND_TITLE[r.kind]}>{KIND_LABEL[r.kind]}</span
                  >
                  <span class="min-w-0 flex-1 truncate font-mono text-[11px] text-fg-faint"
                    >{r.snippet}</span
                  >
                  {#if g.sceneId && onnavigate}
                    <svg
                      class="h-3 w-3 flex-none text-fg-faint opacity-0 transition-opacity group-hover:opacity-100"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      aria-hidden="true"
                    >
                      <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
                    </svg>
                  {/if}
                </button>
              {/each}
            </div>
          {/each}
        {/if}

        <!-- quiet, two-step delete -->
        <button
          type="button"
          onclick={doDelete}
          class="mt-1 self-start text-[11.5px] transition-colors {confirmDelete
            ? 'font-medium text-failure'
            : 'text-fg-faint hover:text-failure'}"
        >
          {confirmDelete
            ? refs.length > 0
              ? `Really delete? ${refs.length} reference${refs.length === 1 ? '' : 's'} will stop matching.`
              : 'Really delete?'
            : 'Delete computed variable'}
        </button>
      </div>
    {/if}
  </div>

  <!-- footer, the prominent save -->
  <div class="flex-none border-t border-border px-4 py-3">
    <button
      type="button"
      onclick={save}
      disabled={!canSave}
      class="w-full rounded-lg bg-accent px-3 py-2 text-[13px] font-semibold text-accent-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
      >{id ? 'Save computed variable' : 'Create computed variable'}</button
    >
  </div>
</div>
