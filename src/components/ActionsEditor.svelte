<script lang="ts">
  // DO effects — a numbered, reorderable list of state mutations (Action[]).
  // Each effect is a one-line sentence-pill ("1  add 1 to score"); the number
  // makes run-order self-evident. Click a pill to edit in place: single-field
  // verbs stay inline pills, multi-field verbs (clamp/roll [min,max]) expand
  // into a small form-card. Value slots reuse the Slice-A FormulaField, so any
  // value can be an expression. Operates only on declared scenario variables.
  import type { Action, LogicNode } from '@/lib/logic/types';
  import type { ScenarioVariable } from '@/types/scenario';
  import { LogicPicker, variablePickerOptions } from '@/lib/ui';
  import FormulaField from './FormulaField.svelte';
  import {
    VERBS,
    isCard,
    needsValue,
    numericOperand,
    summarize,
    newAction,
    changeVerb as verbSwap,
    changeVar as varSwap,
    changeValue as valueSwap,
    changeRange as rangeSwap,
    move,
  } from './actionsLogic';

  let {
    actions = [],
    variables,
    onchange,
  }: {
    actions: Action[];
    variables: ScenarioVariable[];
    onchange: (_next: Action[]) => void;
  } = $props();

  let expanded = $state<number | null>(null);
  let dragIndex = $state<number | null>(null);
  let dragOver = $state<number | null>(null);

  function replace(i: number, next: Action) {
    onchange(actions.map((a, idx) => (idx === i ? next : a)));
  }
  function append() {
    onchange([...actions, newAction(variables)]);
    expanded = actions.length; // open the new effect for editing
  }
  function remove(i: number) {
    onchange(actions.filter((_, idx) => idx !== i));
    if (expanded === i) expanded = null;
    else if (expanded !== null && expanded > i) expanded -= 1;
  }
  function reorder(from: number, to: number) {
    if (from === to) return;
    onchange(move(actions, from, to));
    expanded = expanded === from ? to : null;
  }

  function onDrop(to: number) {
    if (dragIndex !== null) reorder(dragIndex, to);
    dragIndex = null;
    dragOver = null;
  }
</script>

{#if variables.length === 0}
  <p class="text-xs text-fg-faint italic">
    No variables yet. Add some in the Variables panel (<span class="font-mono">&lt;/&gt;</span> in the
    toolbar) to act on them.
  </p>
{:else}
  <ol class="space-y-1.5">
    {#each actions as action, i (i)}
      {@const open = expanded === i}
      <li
        draggable={!open}
        ondragstart={() => (dragIndex = i)}
        ondragend={() => {
          dragIndex = null;
          dragOver = null;
        }}
        ondragover={(e) => {
          e.preventDefault();
          dragOver = i;
        }}
        ondrop={(e) => {
          e.preventDefault();
          onDrop(i);
        }}
        class="rounded-lg border transition-colors {dragOver === i && dragIndex !== null
          ? 'border-accent bg-inset'
          : 'border-border'} {open ? 'bg-inset' : 'bg-surface'}"
      >
        <!-- pill header: handle, up/down (mobile), number, sentence, remove -->
        <div class="flex items-center gap-1.5 px-1.5 py-1">
          <span
            class="hidden sm:flex shrink-0 cursor-grab active:cursor-grabbing text-fg-faint hover:text-fg-muted"
            title="Drag to reorder"
            aria-hidden="true"
          >
            <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
              <circle cx="9" cy="6" r="1.5" /><circle cx="15" cy="6" r="1.5" />
              <circle cx="9" cy="12" r="1.5" /><circle cx="15" cy="12" r="1.5" />
              <circle cx="9" cy="18" r="1.5" /><circle cx="15" cy="18" r="1.5" />
            </svg>
          </span>

          <span class="flex sm:hidden flex-col shrink-0 -my-0.5">
            <button
              onclick={() => reorder(i, i - 1)}
              disabled={i === 0}
              class="p-0.5 text-fg-faint enabled:hover:text-fg disabled:opacity-30"
              aria-label="Move effect up"
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2.5"
                  d="M5 15l7-7 7 7"
                />
              </svg>
            </button>
            <button
              onclick={() => reorder(i, i + 1)}
              disabled={i === actions.length - 1}
              class="p-0.5 text-fg-faint enabled:hover:text-fg disabled:opacity-30"
              aria-label="Move effect down"
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2.5"
                  d="M19 9l-7 7-7-7"
                />
              </svg>
            </button>
          </span>

          <span
            class="shrink-0 w-5 h-5 grid place-items-center rounded-full bg-accent/15 text-accent text-[11px] font-semibold tabular-nums"
            aria-hidden="true">{i + 1}</span
          >

          <button
            onclick={() => (expanded = open ? null : i)}
            class="flex-1 min-w-0 text-left text-sm truncate px-1 py-1 rounded hover:bg-border/40 {open
              ? 'font-medium text-fg'
              : 'text-fg-muted'}"
            aria-expanded={open}
          >
            {summarize(action)}
          </button>

          <button
            onclick={() => remove(i)}
            class="shrink-0 p-1 text-fg-faint hover:text-failure transition-colors"
            title="Remove effect"
            aria-label="Remove effect"
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>

        <!-- editor: inline for pills, form-card for multi-field verbs -->
        {#if open}
          {@const card = isCard(action.type)}
          <div class="px-2.5 pb-2.5 pt-0.5 {card ? 'space-y-2' : ''}">
            <div class="flex flex-wrap items-center gap-1.5">
              <LogicPicker
                class="w-[8.5rem] flex-none"
                value={action.type}
                options={VERBS.map((v) => ({ value: v.type, label: v.label }))}
                ariaLabel="Effect"
                onchange={(t) => replace(i, verbSwap(variables, action, t as Action['type']))}
              />

              <LogicPicker
                class="min-w-[7rem] flex-1"
                value={action.var}
                options={variablePickerOptions(variables)}
                ariaLabel="Variable"
                onchange={(v) => replace(i, varSwap(action, v))}
              />

              {#if !card && needsValue(action.type)}
                <div class="flex-1 min-w-[8rem] basis-40">
                  <FormulaField
                    value={'value' in action ? (action.value as LogicNode | undefined) : undefined}
                    {variables}
                    numeric={numericOperand(variables, action.type, action.var)}
                    onchange={(ast) => replace(i, valueSwap(variables, action, ast))}
                  />
                </div>
              {/if}
            </div>

            {#if card}
              <div class="flex flex-wrap items-end gap-2">
                <label class="flex-1 min-w-[7rem] basis-32">
                  <span class="block mb-0.5 text-[11px] text-fg-faint">min</span>
                  <FormulaField
                    value={'min' in action ? (action.min as LogicNode | undefined) : undefined}
                    {variables}
                    numeric
                    ariaLabel="Minimum"
                    onchange={(ast) => replace(i, rangeSwap(action, 'min', ast))}
                  />
                </label>
                <label class="flex-1 min-w-[7rem] basis-32">
                  <span class="block mb-0.5 text-[11px] text-fg-faint">max</span>
                  <FormulaField
                    value={'max' in action ? (action.max as LogicNode | undefined) : undefined}
                    {variables}
                    numeric
                    ariaLabel="Maximum"
                    onchange={(ast) => replace(i, rangeSwap(action, 'max', ast))}
                  />
                </label>
              </div>
            {/if}
          </div>
        {/if}
      </li>
    {/each}
  </ol>

  <button
    onclick={append}
    class="mt-1.5 inline-flex items-center gap-1 rounded-md py-0.5 text-[11.5px] font-medium text-fg-muted transition-colors hover:text-accent"
  >
    <svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
    </svg>
    Effect
  </button>
{/if}
