<script lang="ts">
  // Visual condition builder (Phase 3 — the Builder's heart). Authors a boolean
  // LogicNode (a guard / visibility / IF) as a list of plain-language clauses
  // joined by all/any, instead of hand-writing JSON AST. Round-trips the
  // canonical shapes; anything it can't represent falls back to a raw-JSON
  // escape hatch so no guard is ever un-editable.
  import type { LogicNode } from '@/lib/logic/types';
  import type { ScenarioVariable, ComputedValue } from '@/types/scenario';
  import { LogicPicker, variablePickerOptions } from '@/lib/ui';
  import { settings } from '@/stores/settingsStore';
  import FormulaField from './FormulaField.svelte';
  import ConditionGroup from './ConditionGroup.svelte';
  import CodeMirrorEditor from './CodeMirrorEditor.svelte';
  import { json } from '@codemirror/lang-json';
  import { Prec } from '@codemirror/state';

  // The shared editor is markdown-oriented and hardcodes markdown() into its
  // language facet. Handing it json() at Prec.highest wins that single-value
  // facet so the raw-AST hatch parses + highlights as JSON (basicSetup's
  // syntaxHighlighting supplies the tags); markdown's parser simply goes unused.
  const jsonHighlighting = Prec.highest(json());
  import {
    type Join,
    type Clause,
    type GroupNode,
    opsFor as opsForV,
    opDef as opDefV,
    varType as varTypeV,
    enumOptions as enumOptionsV,
    numeric as numericV,
    defaultOperand,
    emitGuard,
    parseGuard,
    emitGroup,
    parseGroup,
    newClauseNode,
  } from './conditionLogic';

  let {
    value = undefined,
    variables,
    computed = [],
    onchange,
    seedWhenEmpty = false,
  }: {
    value: LogicNode | undefined;
    variables: ScenarioVariable[];
    /** Computed values — pickable in a clause like any variable (∑-marked). */
    computed?: ComputedValue[];
    onchange: (_next: LogicNode | undefined) => void;
    /**
     * Opened from a "+ Condition" action, so start with one default clause
     * rather than an empty builder offering another "+ Condition". Off by
     * default: elsewhere this builder renders empty without writing anything.
     */
    seedWhenEmpty?: boolean;
  } = $props();

  // Computed values behave as (read-only) variables inside a clause: same type
  // vocabulary, same operators. Project them into the pure clause helpers.
  const allVars = $derived<ScenarioVariable[]>([
    ...variables,
    ...computed.map((c) => ({ id: c.id, label: c.label, type: c.type })),
  ]);

  // Thin wrappers binding the pure clause logic to variables ∪ computed.
  const varType = (id: string) => varTypeV(allVars, id);
  const opsFor = (id: string) => opsForV(allVars, id);
  const opDef = (id: string, op: string) => opDefV(allVars, id, op);
  const enumOptions = (id: string) => enumOptionsV(allVars, id);
  const numeric = (id: string, op: string) => numericV(allVars, id, op);
  const emit = emitGuard;
  const parse = parseGuard;

  // Graduated nested groups (settings.conditionGroups, default ON): when ON the
  // builder renders the recursive AND/OR UI (ConditionGroup) instead of the flat
  // all/any list. The flat fallback remains toggleable, and flipping the setting
  // never rewrites a simple guard's emitted AST.
  const groupsMode = $derived($settings.conditionGroups);

  // ---- state ----
  let raw = $state(false); // raw-JSON escape hatch
  let rawText = $state('');
  let rawError = $state<string | null>(null);
  let join = $state<Join>('all');
  let clauses = $state<Clause[]>([]);
  // Nested-group model (only rendered when groupsMode is ON). Kept alongside the
  // flat model; both initialise from `value` so the flag can flip without loss.
  let root = $state<GroupNode>({ kind: 'group', join: 'all', children: [] });

  /**
   * Is there actually a condition to edit as JSON yet?
   *
   * The raw hatch used to appear the instant the builder opened, beside an
   * empty condition — so clicking "+ Condition" seemed to make an unexplained
   * developer control pop up (owner report 2026-08-16). An empty condition has
   * no AST worth hand-editing, so the hatch waits until there is one.
   */
  const hasCondition = $derived(groupsMode ? root.children.length > 0 : clauses.length > 0);

  /**
   * ...but a SEEDED clause is not one the author shaped.
   *
   * `seedWhenEmpty` (owner call, second pass) makes `+ Condition` add a first
   * clause so one click adds one condition. That silently undid the fix above:
   * the seeded clause satisfies `hasCondition` immediately, so the hatch was
   * back on exactly the click the owner reported. The two changes were made a
   * pass apart and each looked right on its own.
   *
   * The rule that honours both: the hatch waits for an AST the author actually
   * shaped. A default we wrote FOR them, still untouched, does not count.
   * Snapshot-compared rather than flag-tracked, so it cannot drift out of date
   * as new mutation paths are added — every edit changes the shape, and an edit
   * that lands back on the exact default is the default again.
   */
  let seededSnapshot = $state<string | null>(null);
  const conditionShape = $derived(JSON.stringify(groupsMode ? root : clauses));
  const showRawHatch = $derived(hasCondition && conditionShape !== seededSnapshot);

  // Initialise from the incoming value, and RE-SYNC whenever the groups setting
  // flips (review repair, 2026-08-10): the models used to initialise once, so
  // turning grouping OFF over a nested AST rendered an EMPTY flat builder whose
  // next addition emitted from empty — silently replacing the authored logic.
  // On every mode change the active editor re-derives from the CURRENT value;
  // an AST the new mode cannot represent opens the existing raw lossless hatch
  // (never an empty visual model). The raw-mode fallback is decided by the
  // ACTIVE mode's capability: nested parse (groupsMode ON) represents any
  // depth, so only a truly un-representable AST (e.g. a bare expression) opens
  // raw; flat parse (OFF) opens raw on anything deeper than one all/any level.
  let inited = false;
  let syncedMode: boolean | null = null;
  $effect(() => {
    const mode = groupsMode;
    if (inited && mode === syncedMode) return;
    const firstRun = !inited;
    inited = true;
    syncedMode = mode;
    const flat = parse(value);
    const grp = parseGroup(value);
    if (flat) {
      join = flat.join;
      clauses = flat.clauses;
    }
    if (grp) root = grp;
    const parsed = mode ? grp : flat;
    if (!parsed) {
      raw = true;
      rawText = JSON.stringify(value, null, 2);
      rawError = null;
    } else if (!firstRun) {
      // A mode flip landed on a representable AST — leave the hatch.
      raw = false;
      rawError = null;
    }

    // OPT-IN seeding. A host that opened this builder from a "+ Condition"
    // action asks for a first clause, so the click does what it says instead of
    // revealing another "+ Condition" (owner call 2026-08-16). It is opt-in
    // because the builder also renders in places where merely appearing empty
    // must never write a guard. The seeded clause is a real default, so it
    // commits immediately — visible in the row and undoable like any edit.
    if (seedWhenEmpty && firstRun && value === undefined && allVars.length > 0) {
      if (mode) {
        if (root.children.length === 0) seedFirstGroupClause();
      } else if (clauses.length === 0) {
        addClause();
      }
      // What we just wrote on the author's behalf — the shape the raw hatch
      // withholds itself for until they change it.
      seededSnapshot = JSON.stringify(mode ? root : clauses);
    }
  });

  /** The grouped builder's equivalent of `addClause` for an empty root. */
  function seedFirstGroupClause(): void {
    pushGroup({ ...root, children: [newClauseNode(allVars)] });
  }

  function pushGroup(g: GroupNode) {
    root = g;
    onchange(emitGroup(g));
  }

  function push() {
    onchange(emit(join, clauses));
  }
  function addClause() {
    const vid = allVars[0]?.id ?? '';
    const op = opsFor(vid)[0].op;
    clauses = [...clauses, { varId: vid, op, a: defaultOperand(allVars, vid, op), b: 0 }];
    push();
  }
  function removeClause(i: number) {
    clauses = clauses.filter((_, idx) => idx !== i);
    push();
  }
  function update(i: number, patch: Partial<Clause>) {
    clauses = clauses.map((c, idx) => (idx === i ? { ...c, ...patch } : c));
    push();
  }
  function setOp(i: number, op: string) {
    const vid = clauses[i].varId;
    update(i, { op, a: defaultOperand(allVars, vid, op), b: 0 });
  }
  function setVar(i: number, varId: string) {
    // reset op to a valid one for the new type
    const op = opsFor(varId)[0].op;
    update(i, { varId, op, a: defaultOperand(allVars, varId, op), b: 0 });
  }
  // The FormulaField emits an AST operand (or undefined when cleared → default).
  function setOperand(i: number, ast: LogicNode | undefined) {
    const c = clauses[i];
    update(i, { a: ast ?? defaultOperand(allVars, c.varId, c.op) });
  }
  // Range endpoints are plain numeric inputs.
  const toNum = (raw: string): number => (raw === '' || raw === '-' ? 0 : Number(raw));
  function setJoin(j: Join) {
    join = j;
    push();
  }

  // 'in' membership ("is any of"): the operand `a` is a SET (array) of scalar
  // values. For an enum var the set is picked from its declared values; for a
  // string var it's typed in. Duplicates are ignored; removing empties the set.
  function memberValues(c: Clause): (string | number)[] {
    return Array.isArray(c.a) ? (c.a as (string | number)[]) : [];
  }
  function addMember(i: number, val: string | number) {
    const v = typeof val === 'string' ? val.trim() : val;
    if (v === '' || v === undefined || v === null) return;
    const cur = memberValues(clauses[i]);
    if (cur.includes(v)) return;
    update(i, { a: [...cur, v] });
  }
  function removeMember(i: number, val: string | number) {
    update(i, { a: memberValues(clauses[i]).filter((x) => x !== val) });
  }

  function applyRaw() {
    const t = rawText.trim();
    if (t === '') {
      rawError = null;
      onchange(undefined);
      return;
    }
    try {
      onchange(JSON.parse(t) as LogicNode);
      rawError = null;
    } catch {
      rawError = 'Invalid JSON';
    }
  }
  function toRaw() {
    const ast = groupsMode ? emitGroup(root) : emit(join, clauses);
    rawText = JSON.stringify(ast ?? '', null, 2);
    rawError = null;
    raw = true;
  }
  function toVisual() {
    const parsedRaw = (() => {
      try {
        return rawText.trim() ? (JSON.parse(rawText) as LogicNode) : undefined;
      } catch {
        return undefined;
      }
    })();
    if (groupsMode) {
      const g = parseGroup(parsedRaw);
      if (g) {
        pushGroup(g);
        raw = false;
        rawError = null;
      } else {
        rawError =
          "The visual editor can't show this condition's shape yet. Keep editing it as JSON.";
      }
      return;
    }
    const p = parse(parsedRaw);
    if (p) {
      join = p.join;
      clauses = p.clauses;
      raw = false;
      rawError = null;
      push();
    } else {
      rawError =
        "The visual editor can't show this condition's shape yet. Keep editing it as JSON.";
    }
  }
</script>

{#snippet clauseRow(c: Clause, i: number)}
  {@const def = opDef(c.varId, c.op)}
  <div class="flex flex-wrap items-center gap-1.5">
    <LogicPicker
      class="min-w-[7rem] flex-1"
      value={c.varId}
      options={variablePickerOptions(variables, computed)}
      ariaLabel="Variable"
      onchange={(v) => setVar(i, v)}
    />

    <LogicPicker
      class="w-[8.5rem] flex-none"
      value={c.op}
      options={opsFor(c.varId).map((o) => ({ value: o.op, label: o.label }))}
      ariaLabel="Comparison"
      onchange={(op) => setOp(i, op)}
    />

    {#if def?.val === 'one'}
      {#if varType(c.varId) === 'enum'}
        <LogicPicker
          class="w-28 flex-none"
          value={typeof c.a === 'string' ? c.a : ''}
          options={enumOptions(c.varId).map((opt) => ({ value: opt, label: opt, mono: true }))}
          ariaLabel="Value"
          align="right"
          onchange={(v) => update(i, { a: v })}
        />
      {:else}
        <div class="w-36 shrink-0">
          <FormulaField
            value={c.a}
            {variables}
            {computed}
            numeric={numeric(c.varId, c.op)}
            onchange={(ast) => setOperand(i, ast)}
          />
        </div>
      {/if}
    {:else if def?.val === 'range'}
      <input
        type="number"
        value={typeof c.a === 'number' ? c.a : ''}
        onchange={(e) => update(i, { a: toNum((e.target as HTMLInputElement).value) })}
        class="w-14 shrink-0 rounded-md border border-border bg-inset px-2 py-1 text-[12.5px] text-fg focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15"
        aria-label="From"
      />
      <span class="text-xs text-fg-faint">and</span>
      <input
        type="number"
        value={typeof c.b === 'number' ? c.b : ''}
        onchange={(e) => update(i, { b: toNum((e.target as HTMLInputElement).value) })}
        class="w-14 shrink-0 rounded-md border border-border bg-inset px-2 py-1 text-[12.5px] text-fg focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15"
        aria-label="To"
      />
    {:else if def?.val === 'set'}
      <!-- 'in' membership: selected values as removable chips + an add control
           (pick from the enum's values, or type for a string var). -->
      <div class="flex min-w-[6rem] flex-1 flex-wrap items-center gap-1">
        {#each memberValues(c) as m (m)}
          <span
            class="inline-flex items-center gap-1 rounded-md bg-surface-2 px-1.5 py-0.5 text-[11.5px] text-fg"
          >
            <span class="font-mono">{m}</span>
            <button
              type="button"
              onclick={() => removeMember(i, m)}
              class="text-fg-faint transition-colors hover:text-failure"
              aria-label="Remove {m}"
            >
              ×
            </button>
          </span>
        {/each}
        {#if varType(c.varId) === 'enum'}
          {@const remaining = enumOptions(c.varId).filter((o) => !memberValues(c).includes(o))}
          {#if remaining.length}
            <LogicPicker
              class="w-24 flex-none"
              value=""
              options={[
                { value: '', label: '+ value' },
                ...remaining.map((o) => ({ value: o, label: o, mono: true })),
              ]}
              ariaLabel="Add value"
              align="right"
              onchange={(v) => addMember(i, v)}
            />
          {/if}
        {:else}
          <input
            type="text"
            placeholder="+ value"
            onkeydown={(e) => {
              if (e.key === 'Enter') {
                addMember(i, (e.target as HTMLInputElement).value);
                (e.target as HTMLInputElement).value = '';
                e.preventDefault();
              }
            }}
            class="w-20 shrink rounded-md border border-border bg-inset px-2 py-1 text-[12.5px] text-fg focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15"
            aria-label="Add value"
          />
        {/if}
      </div>
    {/if}

    <button
      onclick={() => removeClause(i)}
      class="ml-auto shrink-0 p-1 text-fg-faint transition-colors hover:text-failure"
      title="Remove condition"
      aria-label="Remove condition"
    >
      <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          d="M6 18L18 6M6 6l12 12"
        />
      </svg>
    </button>
  </div>
{/snippet}

{#snippet footerRow()}
  <button
    onclick={addClause}
    class="inline-flex items-center gap-1 rounded-md py-0.5 text-[11.5px] font-medium text-fg-muted transition-colors hover:text-accent"
  >
    <svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
    </svg>
    Condition
  </button>
  {#if showRawHatch}
    <button
      onclick={toRaw}
      class="ml-auto text-[11px] text-fg-faint transition-colors hover:text-fg-muted"
      title="Edit this condition as its raw JSON: the escape hatch for shapes the visual editor cannot show"
    >
      Edit as JSON
    </button>
  {/if}
{/snippet}

{#if allVars.length === 0}
  <p class="text-xs text-fg-faint italic">No variables yet. Add some to build a condition.</p>
{:else if raw}
  <div class="space-y-1.5">
    <!-- Raw AST hatch: a calm, tall JSON well (min-h shows a real logic block at
         a glance) on the editor's bordered inset surface. The shared
         CodeMirrorEditor renders it — `transparent` strips its own panel bg so
         the well's bg-inset shows through, and jsonHighlighting colours the AST.
         Parse-on-edit keeps the applyRaw / rawError round-trip identical. -->
    <div
      class="min-h-[180px] w-full overflow-hidden rounded-md border border-border bg-inset transition-colors focus-within:border-accent focus-within:ring-[3px] focus-within:ring-accent/15"
    >
      <CodeMirrorEditor
        value={rawText}
        onchange={(v) => {
          rawText = v;
          applyRaw();
        }}
        extensions={jsonHighlighting}
        transparent
        class="min-h-[180px] leading-relaxed"
        placeholder={'{ "and": [ { ">": [ { "var": "score" }, 30 ] } ] }'}
      />
    </div>
    {#if rawError}<p class="text-xs text-failure">{rawError}</p>{/if}
    <button
      onclick={toVisual}
      class="text-[11.5px] font-medium text-accent hover:text-accent-strong"
      >← Back to the visual builder</button
    >
  </div>
{:else if groupsMode}
  <!-- Graduated recursive nested AND/OR groups. The raw-JSON hatch stays. -->
  <div class="space-y-1.5">
    <ConditionGroup group={root} {variables} {computed} root onchange={pushGroup} />
    {#if showRawHatch}
      <button
        onclick={toRaw}
        class="text-[11px] text-fg-faint transition-colors hover:text-fg-muted"
        title="Edit this condition as its raw JSON: the escape hatch for shapes the visual editor cannot show"
      >
        Edit as JSON
      </button>
    {/if}
  </div>
{:else if clauses.length > 1}
  <!-- group box (mockup .grp-box): joiner pill header + a colored rail — the
       indentation IS the grouping, no parentheses to balance -->
  <div class="rounded-[10px] border border-border bg-surface/50 p-2.5">
    <div class="mb-2 flex items-center gap-2">
      <span class="text-[10px] font-semibold uppercase tracking-[0.14em] text-fg-faint">Match</span>
      <button
        type="button"
        onclick={() => setJoin(join === 'all' ? 'any' : 'all')}
        class="rounded-[5px] border px-1.5 py-px text-[10px] font-bold tracking-[0.12em] transition-colors {join ===
        'all'
          ? 'border-accent/35 bg-accent/10 text-accent-strong'
          : 'border-warning/35 bg-warning/10 text-warning'}"
        title={join === 'all' ? 'Switch to ANY (OR)' : 'Switch to ALL (AND)'}
      >
        {join === 'all' ? 'ALL (AND)' : 'ANY (OR)'}
      </button>
      <span class="text-[10px] text-fg-faint">of these</span>
    </div>
    <div
      class="relative flex flex-col gap-2 pl-[18px] before:absolute before:bottom-1 before:left-[6px] before:top-1 before:w-[2px] before:rounded-full {join ===
      'all'
        ? 'before:bg-accent/55'
        : 'before:bg-warning/55'}"
    >
      {#each clauses as c, i (i)}
        {@render clauseRow(c, i)}
      {/each}
    </div>
    <div class="mt-2 flex items-center gap-3 border-t border-border pt-2">
      {@render footerRow()}
    </div>
  </div>
{:else}
  <div class="space-y-2">
    {#each clauses as c, i (i)}
      {@render clauseRow(c, i)}
    {/each}
    <div class="flex items-center gap-3">
      {@render footerRow()}
    </div>
  </div>
{/if}
