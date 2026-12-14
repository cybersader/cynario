<script module lang="ts">
  export interface ListboxOption {
    value: string;
    label: string;
    /** Optional secondary line shown muted under the label. */
    description?: string;
    disabled?: boolean;
  }
</script>

<script lang="ts">
  // Listbox — the designed, accessible single-select that replaces every basic
  // native <select> / hand-rolled dropdown on the public (non-editor) pages.
  // Reads as a proper token-styled form field; the open panel is PORTALED to
  // document.body with fixed positioning off the trigger's rect (shared
  // popoverPortal machinery) so it is immune to overflow-hidden / scroll-within
  // ancestors, edge-flips horizontally, and opens upward when the space below
  // can't fit it. Full keyboard model: ↑/↓ roving, Home/End, Enter/Space apply,
  // Esc closes + refocuses, and type-ahead (type letters to jump). Rows are
  // role=option with aria-selected; the panel is role=listbox. Coarse-pointer
  // (touch) rows/trigger clear the 44px target. Token-only — dark + light.
  //
  // Modeled on LogicPicker (the proven listbox), generalized to plain options.
  import { tick } from 'svelte';
  import { portal, popoverPosition, popoverDismiss } from './popoverPortal';

  let {
    value = '',
    options = [],
    onchange,
    placeholder = 'Select…',
    ariaLabel = 'Select an option',
    /** Quiet inline label rendered inside the trigger, before the value. */
    leadLabel,
    hideLeadOnPhone = false,
    disabled = false,
    align = 'left',
    size = 'md',
    class: klass = '',
  }: {
    value?: string;
    options: ListboxOption[];
    onchange: (_v: string) => void;
    placeholder?: string;
    ariaLabel?: string;
    leadLabel?: string;
    hideLeadOnPhone?: boolean;
    disabled?: boolean;
    align?: 'left' | 'right';
    size?: 'sm' | 'md';
    class?: string;
  } = $props();

  let open = $state(false);
  let active = $state(0);
  let rootEl = $state<HTMLDivElement | undefined>(undefined);
  let listEl = $state<HTMLUListElement | undefined>(undefined);
  let triggerEl = $state<HTMLButtonElement | undefined>(undefined);

  const uid = $props.id();
  const panelId = `${uid}-listbox`;

  const selected = $derived(options.find((o) => o.value === value));

  let panelStyle = $state('');
  let openUp = $state(false);

  const PANEL_MAX_W = 320;
  const PANEL_MAX_H = 288;
  const GAP = 6;

  // type-ahead buffer — accumulates typed chars, resets after a short pause.
  let typed = '';
  let typedAt = 0;

  function firstEnabled(from: number, dir: number): number {
    const n = options.length;
    for (let i = 0; i < n; i++) {
      const idx = (from + dir * i + n) % n;
      if (!options[idx]?.disabled) return idx;
    }
    return from;
  }

  function openPanel() {
    if (disabled) return;
    const idx = options.findIndex((o) => o.value === value);
    active = idx >= 0 ? idx : firstEnabled(0, 1);
    const placement = popoverPosition((triggerEl ?? rootEl)?.getBoundingClientRect(), {
      maxWidth: PANEL_MAX_W,
      maxHeight: PANEL_MAX_H,
      gap: GAP,
      align,
      matchWidth: 'min',
    });
    panelStyle = placement.style;
    openUp = placement.openUp;
    open = true;
  }
  function close(refocus = false) {
    open = false;
    if (refocus) triggerEl?.focus();
  }
  function choose(o: ListboxOption) {
    if (o.disabled) return;
    close(true);
    if (o.value !== value) onchange(o.value);
  }

  async function move(delta: number) {
    if (options.length === 0) return;
    active = firstEnabled(active + delta, delta >= 0 ? 1 : -1);
    await tick();
    listEl?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  function typeahead(ch: string) {
    const now = Date.now();
    typed = now - typedAt > 700 ? ch : typed + ch;
    typedAt = now;
    const q = typed.toLowerCase();
    // prefer a match AFTER the active row so repeated same-letter cycles.
    const start = typed.length === 1 ? active + 1 : active;
    const n = options.length;
    for (let i = 0; i < n; i++) {
      const idx = (start + i) % n;
      const o = options[idx];
      if (o && !o.disabled && o.label.toLowerCase().startsWith(q)) {
        active = idx;
        tick().then(() =>
          listEl?.querySelector(`[data-idx="${idx}"]`)?.scrollIntoView({ block: 'nearest' })
        );
        return;
      }
    }
  }

  function onTriggerKeydown(e: KeyboardEvent) {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openPanel();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      move(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      move(-1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      active = firstEnabled(0, 1);
    } else if (e.key === 'End') {
      e.preventDefault();
      active = firstEnabled(options.length - 1, -1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const o = options[active];
      if (o) choose(o);
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      close(e.key === 'Escape');
    } else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      typeahead(e.key);
    }
  }

  $effect(() => {
    if (!open) return;
    return popoverDismiss({
      inside: () => [rootEl, listEl],
      panel: () => listEl,
      onDismiss: (reason) => close(reason === 'escape'),
    });
  });

  const triggerPad = $derived(size === 'sm' ? 'px-2.5 py-1.5 text-[13px]' : 'px-3 py-2 text-sm');
</script>

<div bind:this={rootEl} class="relative {klass}">
  <button
    bind:this={triggerEl}
    type="button"
    {disabled}
    onclick={() => (open ? close() : openPanel())}
    onkeydown={onTriggerKeydown}
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-controls={open ? panelId : undefined}
    aria-label={ariaLabel}
    class="flex w-full items-center gap-2 rounded-lg border bg-inset text-left font-medium text-fg transition-colors coarse:min-h-[44px] disabled:cursor-not-allowed disabled:opacity-40 {triggerPad} {open
      ? 'border-accent ring-[3px] ring-accent/15'
      : 'border-border-strong hover:border-fg-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/15'}"
  >
    {#if leadLabel}
      <span class="flex-none text-fg-faint {hideLeadOnPhone ? 'hidden sm:inline' : ''}"
        >{leadLabel}</span
      >
    {/if}
    <span class="min-w-0 flex-1 truncate {selected ? 'text-fg' : 'text-fg-faint font-normal'}"
      >{selected ? selected.label : placeholder}</span
    >
    <svg
      class="ml-auto h-4 w-4 flex-none text-fg-faint transition-transform {open
        ? 'rotate-180'
        : ''}"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      aria-hidden="true"
    >
      <path stroke-linecap="round" stroke-linejoin="round" d="M6 9l6 6 6-6" />
    </svg>
  </button>

  {#if open}
    <ul
      bind:this={listEl}
      use:portal
      id={panelId}
      role="listbox"
      tabindex="-1"
      aria-label={ariaLabel}
      style={panelStyle}
      class="listbox-panel fixed z-[100] max-h-72 w-max max-w-[min(20rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-border bg-surface p-1.5 shadow-lg {openUp
        ? 'origin-bottom'
        : 'origin-top'}"
    >
      {#each options as o, i (o.value)}
        <li>
          <button
            type="button"
            role="option"
            data-idx={i}
            aria-selected={o.value === value}
            aria-disabled={o.disabled}
            disabled={o.disabled}
            onmousedown={(e) => {
              e.preventDefault();
              choose(o);
            }}
            onmousemove={() => !o.disabled && (active = i)}
            class="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors coarse:py-2.5 disabled:cursor-not-allowed disabled:opacity-40 {i ===
              active && !o.disabled
              ? 'bg-inset'
              : ''}"
          >
            <span class="min-w-0 flex-1">
              <span
                class="block truncate text-[13.5px] {o.value === value
                  ? 'font-semibold text-fg'
                  : 'text-fg-muted'}">{o.label}</span
              >
              {#if o.description}
                <span class="mt-0.5 block truncate text-[11.5px] text-fg-faint"
                  >{o.description}</span
                >
              {/if}
            </span>
            {#if o.value === value}
              <svg
                class="mt-0.5 h-4 w-4 flex-none text-accent"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.5"
                aria-hidden="true"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            {/if}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .listbox-panel {
    animation: listboxIn 0.1s ease-out;
  }
  @keyframes listboxIn {
    from {
      opacity: 0;
      transform: scale(0.97);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }
</style>
