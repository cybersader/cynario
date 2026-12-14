<script lang="ts">
  // Recursive AND/OR condition group (graduated settings.conditionGroups path).
  // Renders ONE group as the mockup's boxed region (3-editor-synthesis.html):
  // a header joiner pill (ALL (AND) / ANY (OR) — click to toggle) + a colored
  // indentation rail (accent for AND, warning for OR). Indentation IS the
  // grouping — no literal parentheses. Children are leaf clauses (same
  // LogicPicker vocabulary as the flat builder) or nested groups (this same
  // component, recursively). The footer adds a "+ Condition" or a "+ Group".
  //
  // Purely controlled: it never keeps its own copy of the tree — every edit
  // rebuilds this group immutably and bubbles up through `onchange`, so the
  // ConditionBuilder root owns the single source of truth and pushes the
  // emitted AST out. Computed values are pickable exactly like variables.
  import Self from './ConditionGroup.svelte';
  import type { LogicNode } from '@/lib/logic/types';
  import type { ScenarioVariable, ComputedValue } from '@/types/scenario';
  import { LogicPicker, variablePickerOptions } from '@/lib/ui';
  import FormulaField from './FormulaField.svelte';
  import {
    type Clause,
    type CondNode,
    type GroupNode,
    opsFor as opsForV,
    opDef as opDefV,
    varType as varTypeV,
    enumOptions as enumOptionsV,
    numeric as numericV,
    defaultOperand,
    newClauseNode,
    newGroupNode,
  } from './conditionLogic';

  let {
    group,
    variables,
    computed = [],
    root = false,
    onchange,
    onremove,
  }: {
    group: GroupNode;
    variables: ScenarioVariable[];
    computed?: ComputedValue[];
    /** The outermost group can't be removed (no ✕ on its header). */
    root?: boolean;
    onchange: (_next: GroupNode) => void;
    onremove?: () => void;
  } = $props();

  // Computed values behave as (read-only) variables inside a clause — project
  // them into the pure clause helpers, same as the flat builder.
  const allVars = $derived<ScenarioVariable[]>([
    ...variables,
    ...computed.map((c) => ({ id: c.id, label: c.label, type: c.type })),
  ]);

  const varType = (id: string) => varTypeV(allVars, id);
  const opsFor = (id: string) => opsForV(allVars, id);
  const opDef = (id: string, op: string) => opDefV(allVars, id, op);
  const enumOptions = (id: string) => enumOptionsV(allVars, id);
  const numeric = (id: string, op: string) => numericV(allVars, id, op);

  const isAnd = $derived(group.join === 'all');

  // ---- immutable tree edits (bubble up through onchange) ----
  const withChildren = (children: CondNode[]) => onchange({ ...group, children });
  function replaceChild(i: number, child: CondNode) {
    withChildren(group.children.map((c, idx) => (idx === i ? child : c)));
  }
  function removeChild(i: number) {
    withChildren(group.children.filter((_, idx) => idx !== i));
  }
  const addClause = () => withChildren([...group.children, newClauseNode(allVars)]);
  const addGroup = () => withChildren([...group.children, newGroupNode(allVars)]);
  const toggleJoin = () => onchange({ ...group, join: isAnd ? 'any' : 'all' });

  // ---- clause-child edits ----
  function patchClause(i: number, patch: Partial<Clause>) {
    const child = group.children[i];
    if (child.kind !== 'clause') return;
    replaceChild(i, { kind: 'clause', clause: { ...child.clause, ...patch } });
  }
  function setVar(i: number, varId: string) {
    const op = opsFor(varId)[0].op;
    patchClause(i, { varId, op, a: defaultOperand(allVars, varId, op), b: 0 });
  }
  function setOp(i: number, op: string) {
    const child = group.children[i];
    if (child.kind !== 'clause') return;
    patchClause(i, { op, a: defaultOperand(allVars, child.clause.varId, op), b: 0 });
  }
  function setOperand(i: number, ast: LogicNode | undefined) {
    const child = group.children[i];
    if (child.kind !== 'clause') return;
    patchClause(i, { a: ast ?? defaultOperand(allVars, child.clause.varId, child.clause.op) });
  }
  const toNum = (raw: string): number => (raw === '' || raw === '-' ? 0 : Number(raw));

  // 'in' membership set editor — mirrors ConditionBuilder's, over the tree.
  function memberValues(c: Clause): (string | number)[] {
    return Array.isArray(c.a) ? (c.a as (string | number)[]) : [];
  }
  function addMember(i: number, val: string | number) {
    const child = group.children[i];
    if (child.kind !== 'clause') return;
    const v = typeof val === 'string' ? val.trim() : val;
    if (v === '' || v === undefined || v === null) return;
    const cur = memberValues(child.clause);
    if (cur.includes(v)) return;
    patchClause(i, { a: [...cur, v] });
  }
  function removeMember(i: number, val: string | number) {
    const child = group.children[i];
    if (child.kind !== 'clause') return;
    patchClause(i, { a: memberValues(child.clause).filter((x) => x !== val) });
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
          onchange={(v) => patchClause(i, { a: v })}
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
        onchange={(e) => patchClause(i, { a: toNum((e.target as HTMLInputElement).value) })}
        class="w-14 shrink-0 rounded-md border border-border bg-inset px-2 py-1 text-[12.5px] text-fg focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15"
        aria-label="From"
      />
      <span class="text-xs text-fg-faint">and</span>
      <input
        type="number"
        value={typeof c.b === 'number' ? c.b : ''}
        onchange={(e) => patchClause(i, { b: toNum((e.target as HTMLInputElement).value) })}
        class="w-14 shrink-0 rounded-md border border-border bg-inset px-2 py-1 text-[12.5px] text-fg focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15"
        aria-label="To"
      />
    {:else if def?.val === 'set'}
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
      onclick={() => removeChild(i)}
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

<!-- group box: solid at the root, dashed for nested subgroups (mockup .grp-box
     / .grp-box.dashed). The header joiner pill toggles ALL (AND) ⇄ ANY (OR). -->
<div
  class="rounded-[10px] border p-2.5 {root
    ? 'border-border bg-surface/50'
    : 'border-dashed border-border bg-surface/30'}"
>
  <div class="mb-2 flex items-center gap-2">
    {#if root}
      <span class="text-[10px] font-semibold uppercase tracking-[0.14em] text-fg-faint">Match</span>
    {/if}
    <button
      type="button"
      onclick={toggleJoin}
      class="rounded-[5px] border px-1.5 py-px text-[10px] font-bold tracking-[0.12em] transition-colors {isAnd
        ? 'border-accent/35 bg-accent/10 text-accent-strong'
        : 'border-warning/35 bg-warning/10 text-warning'}"
      title={isAnd ? 'Switch to ANY (OR)' : 'Switch to ALL (AND)'}
    >
      {isAnd ? 'ALL (AND)' : 'ANY (OR)'}
    </button>
    <span class="text-[10px] text-fg-faint">of these</span>
    {#if !root}
      <button
        onclick={() => onremove?.()}
        class="ml-auto shrink-0 p-1 text-fg-faint transition-colors hover:text-failure"
        title="Remove group"
        aria-label="Remove group"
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
    {/if}
  </div>

  {#if group.children.length === 0}
    <p class="pl-[18px] text-[11.5px] italic text-fg-faint">No conditions yet. Add one below.</p>
  {:else}
    <!-- the rail: indentation IS the grouping. Accent for AND, warning for OR. -->
    <div
      class="relative flex flex-col gap-2 pl-[18px] before:absolute before:bottom-1 before:left-[6px] before:top-1 before:w-[2px] before:rounded-full {isAnd
        ? 'before:bg-accent/55'
        : 'before:bg-warning/55'}"
    >
      {#each group.children as child, i (i)}
        {#if child.kind === 'clause'}
          {@render clauseRow(child.clause, i)}
        {:else}
          <Self
            group={child}
            {variables}
            {computed}
            onchange={(g) => replaceChild(i, g)}
            onremove={() => removeChild(i)}
          />
        {/if}
      {/each}
    </div>
  {/if}

  <div class="mt-2 flex items-center gap-3 border-t border-border pt-2">
    <button
      onclick={addClause}
      class="inline-flex items-center gap-1 rounded-md py-0.5 text-[11.5px] font-medium text-fg-muted transition-colors hover:text-accent"
    >
      <svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
      </svg>
      Condition
    </button>
    <button
      onclick={addGroup}
      class="inline-flex items-center gap-1 rounded-md py-0.5 text-[11.5px] font-medium text-fg-muted transition-colors hover:text-accent"
    >
      <svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <rect x="4" y="4" width="16" height="16" rx="2" stroke-width="2" />
      </svg>
      Group
    </button>
  </div>
</div>
