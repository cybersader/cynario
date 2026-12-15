<script lang="ts">
  // Compact free-text expression input for a single value slot. Authors type a
  // formula (`min(hp, 10)`, `score + 5`, `"yes"`); we parse + validate it live
  // and emit the canonical LogicNode AST. Autocomplete covers the declared
  // variables, the 13 functions (with signatures), and the operators. Fail
  // closed: an invalid formula is flagged and is NOT emitted as a value.
  //
  // DISCOVERABILITY (the Notion/Airtable formula-field pattern): focusing the
  // field — even empty — opens the panel in a BROWSE state: the author's
  // variables (grouped Variables / ∑ Computed, with LogicPicker's type badges
  // + muted initial values) then the functions (name + signature), operators
  // last. The panel content IS the teaching — no helper prose. A quiet
  // trailing ƒ affordance toggles it for mouse and touch. Typing narrows the
  // same list seamlessly.
  import { tick } from 'svelte';
  import type { LogicNode } from '@/lib/logic/types';
  import type { ScenarioVariable, ComputedValue } from '@/types/scenario';
  import { portal, popoverPosition, popoverDismiss } from '@/lib/ui/popoverPortal';
  import { variableOption, computedOption, type PickerTone } from '@/lib/ui/logicOptions';
  import {
    tryParseFormula,
    safeEmitFormula,
    FN_SIGNATURES,
    FN_SIG_MAP,
    OPERATOR_TOKENS,
  } from '@/lib/logic/formula';

  let {
    value = undefined,
    variables,
    computed = [],
    onchange,
    placeholder = '',
    numeric = false,
    class: className = '',
    ariaLabel = 'Value',
  }: {
    value: LogicNode | undefined;
    variables: ScenarioVariable[];
    /** Computed values — referenced by name like any variable (∑ in the list). */
    computed?: ComputedValue[];
    onchange: (_next: LogicNode | undefined) => void;
    placeholder?: string;
    /** Hint: when cleared, fall back to 0 (numeric slots) vs '' (text slots). */
    numeric?: boolean;
    class?: string;
    ariaLabel?: string;
  } = $props();

  type Suggestion = {
    kind: 'var' | 'fn' | 'op';
    label: string;
    detail?: string;
    insert: string;
    /** Group header rendered once per run (Variables / Computed / Functions / Operators). */
    group?: string;
    /** Type badge — LogicPicker's vocabulary (number / on-off / text / choice / list). */
    badge?: string;
    tone?: PickerTone;
    /** ∑-marked computed value. */
    computed?: boolean;
    /** Hover tip only (a variable's label, a function's doc) — no inline prose. */
    title?: string;
  };

  let inputEl = $state<HTMLInputElement | undefined>(undefined);
  let listEl = $state<HTMLUListElement | undefined>(undefined);
  let text = $state('');
  let error = $state<string | null>(null);
  let suggestions = $state<Suggestion[]>([]);
  let open = $state(false);
  let active = $state(0);
  let sigHint = $state<string | null>(null);

  // The suggestion list is PORTALED to document.body (shared popoverPortal
  // machinery) — its hosts (the right aside, the floating computed-editor
  // Panel) are overflow-hidden / scroll columns that would otherwise clip it
  // or force scroll-within-scroll. Fixed at the input's rect, exact width,
  // flipping upward when the space below is short.
  let panelStyle = $state('');
  const LIST_MAX_H = 240; // max-h-56 list + py-1 padding + hairline borders
  const GAP = 4; // the old mt-1

  // Sync external value -> text without clobbering the caret mid-edit. We track
  // the JSON of the value we last rendered/emitted; only a genuinely new value
  // (undo/redo, switching nodes) resets the field.
  // numeric slots hint a numeric placeholder; both still accept any formula.
  const ph = $derived(placeholder || (numeric ? 'number or formula' : 'value or formula'));

  let lastSync = $state('');
  $effect(() => {
    const key = JSON.stringify(value ?? null);
    if (key !== lastSync) {
      lastSync = key;
      text = safeEmitFormula(value);
      error = null;
    }
  });

  function commit(t: string) {
    const trimmed = t.trim();
    if (trimmed === '') {
      error = null;
      lastSync = JSON.stringify(null);
      onchange(undefined);
      return;
    }
    const { ast, error: err } = tryParseFormula(trimmed);
    if (err !== undefined || ast === undefined) {
      error = err ?? 'invalid formula';
      // fail closed — keep the last valid value, do not emit
      return;
    }
    error = null;
    lastSync = JSON.stringify(ast);
    onchange(ast);
  }

  // ── autocomplete ───────────────────────────────────────────────────────────
  function wordBefore(caret: number): { token: string; start: number } {
    const before = text.slice(0, caret);
    const m = before.match(/([A-Za-z_][A-Za-z0-9_.]*)$/);
    if (m) return { token: m[1], start: caret - m[1].length };
    return { token: '', start: caret };
  }

  /** Innermost open function call before the caret, for the signature hint. */
  function activeSignature(caret: number): string | null {
    const before = text.slice(0, caret);
    const stack: string[] = [];
    for (let i = 0; i < before.length; i++) {
      const ch = before[i];
      if (ch === '(') {
        let j = i - 1;
        while (j >= 0 && /\s/.test(before[j])) j--;
        let end = j;
        while (j >= 0 && /[A-Za-z0-9_]/.test(before[j])) j--;
        stack.push(before.slice(j + 1, end + 1));
      } else if (ch === ')') {
        stack.pop();
      }
    }
    for (let k = stack.length - 1; k >= 0; k--) {
      const s = FN_SIG_MAP.get(stack[k]);
      if (s) return s.sig;
    }
    return null;
  }

  function refresh() {
    const caret = inputEl?.selectionStart ?? text.length;
    sigHint = activeSignature(caret);
    const { token } = wordBefore(caret);
    const q = token.toLowerCase();

    // Rows reuse LogicPicker's vocabulary (via the shared logicOptions
    // builders): mono ids, type badges, muted "= initial" details, ∑ chips.
    const vars: Suggestion[] = variables
      .filter((v) => !q || v.id.toLowerCase().includes(q))
      .map((v) => {
        const o = variableOption(v);
        return {
          kind: 'var' as const,
          label: v.id,
          detail: o.detail || undefined,
          badge: o.badge,
          tone: o.tone,
          insert: v.id,
          group: 'Variables',
          title: v.label !== v.id ? v.label : undefined,
        };
      });
    const comps: Suggestion[] = computed
      .filter((c) => !q || c.id.toLowerCase().includes(q))
      .map((c) => {
        const o = computedOption(c);
        return {
          kind: 'var' as const,
          label: c.id,
          badge: o.badge,
          tone: o.tone,
          computed: true,
          insert: c.id,
          group: 'Computed',
          title: c.label !== c.id ? c.label : undefined,
        };
      });
    // label + detail compose the full signature: `round` + `(number, places?)`.
    const fns: Suggestion[] = FN_SIGNATURES.filter(
      (f) => !q || f.name.toLowerCase().includes(q)
    ).map((f) => ({
      kind: 'fn' as const,
      label: f.name,
      detail: f.sig.startsWith(f.name) ? f.sig.slice(f.name.length) : f.sig,
      insert: `${f.name}(`,
      group: 'Functions',
      title: f.doc,
    }));
    // Operators only when the token is empty (symbol input is tap-friendly here).
    const ops: Suggestion[] = q
      ? []
      : OPERATOR_TOKENS.map((o) => ({
          kind: 'op' as const,
          label: o.token,
          detail: o.label,
          insert: ` ${o.token} `,
          group: 'Operators',
        }));

    suggestions = [...vars, ...comps, ...fns, ...ops];
    active = 0;
    open = suggestions.length > 0;
    if (open) {
      const r = inputEl?.getBoundingClientRect();
      panelStyle = popoverPosition(r, {
        maxWidth: r?.width ?? 0,
        maxHeight: LIST_MAX_H,
        gap: GAP,
        matchWidth: 'exact',
      }).style;
    }
  }

  // While-open dismissal (shared popoverPortal machinery): any outer scroll /
  // resize closes (the fixed position would go stale — the list's own scroll
  // doesn't); click-outside treats the portaled list as inside; Escape closes
  // (the input's own keydown already handles it while focused).
  $effect(() => {
    if (!open) return;
    return popoverDismiss({
      inside: () => [inputEl, listEl],
      panel: () => listEl,
      onDismiss: () => (open = false),
    });
  });

  async function applySuggestion(s: Suggestion) {
    const el = inputEl;
    if (!el) return;
    const caret = el.selectionStart ?? text.length;
    const { start } = wordBefore(caret);
    // For operators the "word" is empty, so insert at the caret.
    const from = s.kind === 'op' ? caret : start;
    const next = text.slice(0, from) + s.insert + text.slice(caret);
    text = next;
    commit(next);
    await tick();
    if (inputEl) {
      const pos = from + s.insert.length;
      inputEl.focus();
      inputEl.setSelectionRange(pos, pos);
    }
    refresh();
  }

  function onInput(e: Event) {
    text = (e.target as HTMLInputElement).value;
    commit(text);
    refresh();
  }

  function onKeydown(e: KeyboardEvent) {
    if (!open || suggestions.length === 0) {
      if (e.key === 'ArrowDown') {
        refresh();
        e.preventDefault();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      setActive((active + 1) % suggestions.length);
      e.preventDefault();
    } else if (e.key === 'ArrowUp') {
      setActive((active - 1 + suggestions.length) % suggestions.length);
      e.preventDefault();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      applySuggestion(suggestions[active]);
    } else if (e.key === 'Escape') {
      open = false;
      e.preventDefault();
    }
  }

  /** Roving highlight + keep the active row visible in the browse list. */
  function setActive(i: number) {
    active = i;
    listEl?.querySelector(`[data-idx="${i}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }

  /** The quiet trailing ƒ handle — toggles the browse panel (mouse + touch). */
  function toggleBrowse() {
    if (open) {
      open = false;
    } else {
      inputEl?.focus();
      refresh();
    }
  }

  const kindColor = (k: Suggestion['kind']) =>
    k === 'var' ? 'text-accent' : k === 'fn' ? 'text-success' : 'text-fg-muted';

  /** Badge tints — same token roles as LogicPicker's TONE map. */
  const TONE: Record<PickerTone, string> = {
    info: 'bg-info/10 text-info',
    success: 'bg-success/10 text-success',
    warning: 'bg-warning/10 text-warning',
    accent: 'bg-accent/10 text-accent-strong',
    neutral: 'bg-surface-2 text-fg-muted',
  };
</script>

<div class={className}>
  <div class="relative">
    <input
      bind:this={inputEl}
      type="text"
      value={text}
      oninput={onInput}
      onkeydown={onKeydown}
      onfocus={refresh}
      onblur={() => setTimeout(() => (open = false), 120)}
      spellcheck="false"
      autocomplete="off"
      autocapitalize="off"
      autocorrect="off"
      placeholder={ph}
      aria-label={ariaLabel}
      aria-invalid={error ? 'true' : 'false'}
      class="w-full rounded-md border bg-inset py-1 pl-2 pr-7 font-mono text-[12.5px] text-fg focus:outline-none focus:ring-[3px] coarse:pr-9 {error
        ? 'border-failure focus:ring-failure/15'
        : 'border-border hover:border-border-strong focus:border-accent focus:ring-accent/15'}"
    />
    <!-- The quiet "there's more here" handle — aria-label + title only, no prose. -->
    <button
      type="button"
      tabindex="-1"
      aria-label="Insert a variable or function"
      title="Insert a variable or function"
      aria-expanded={open}
      onmousedown={(e) => e.preventDefault()}
      onclick={toggleBrowse}
      class="absolute inset-y-px right-px flex w-7 items-center justify-center rounded-r-md font-mono text-[13px] italic leading-none transition-colors coarse:w-9 {open
        ? 'text-accent'
        : 'text-fg-faint hover:text-fg-muted'}"
    >ƒ</button>
  </div>

  {#if error && text.trim() !== ''}
    <p class="mt-0.5 text-[11px] leading-tight text-failure">{error}</p>
  {/if}

  {#if open && suggestions.length > 0}
    <!-- PORTALED to document.body: fixed at the input's rect (exact width), so
         no overflow-hidden host can clip it. z matches LogicPicker (a formula
         slot can sit inside a floating panel / the mobile editor takeover). -->
    <ul
      bind:this={listEl}
      use:portal
      style={panelStyle}
      class="fixed z-[100] max-h-56 overflow-y-auto rounded-lg border border-border-strong bg-surface shadow-lg py-1"
      role="listbox"
    >
      {#if sigHint}
        <li class="px-2.5 py-1 text-[11px] font-mono text-fg-faint border-b border-border-strong/60">
          {sigHint}
        </li>
      {/if}
      {#each suggestions as s, i (s.kind + s.label)}
        {#if s.group && (i === 0 || suggestions[i - 1].group !== s.group)}
          <li
            class="px-2.5 pb-0.5 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-fg-faint first:pt-1.5"
            aria-hidden="true"
          >
            {s.group}
          </li>
        {/if}
        <li>
          <button
            type="button"
            role="option"
            data-idx={i}
            aria-selected={i === active}
            title={s.title}
            onmousedown={(e) => {
              e.preventDefault();
              applySuggestion(s);
            }}
            onmousemove={() => (active = i)}
            class="w-full flex items-center gap-2 px-2.5 py-2 text-left text-sm hover:bg-inset coarse:py-2.5 {i ===
            active
              ? 'bg-inset'
              : ''}"
          >
            {#if s.computed}
              <span
                class="flex-none rounded border border-warning/30 bg-warning/10 px-1 font-mono text-[10px] leading-[1.5] text-warning"
                aria-hidden="true">∑</span
              >
            {/if}
            <span class="font-mono {kindColor(s.kind)}">{s.label}</span>
            {#if s.detail}
              <span class="min-w-0 truncate font-mono text-[11px] text-fg-faint">{s.detail}</span>
            {/if}
            {#if s.badge}
              <span
                class="ml-auto flex-none rounded px-1.5 py-px text-[10px] font-semibold {TONE[
                  s.tone ?? 'neutral'
                ]}">{s.badge}</span
              >
            {/if}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>
