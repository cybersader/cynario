<script lang="ts">
  // LogicPicker — the designed listbox that replaces every bare <select> in the
  // logic-authoring surfaces (R1.5 hard rule). Trigger reads as a pill field
  // (bg-inset + hairline; accent border + soft ring while open, matching the
  // approved 3-editor-synthesis mockup's .pill-input). The open panel is an airy
  // card list: grouped rows with mono labels, type BADGES, muted details, and
  // the `∑` computed marker.
  //
  // Mechanics reuse BuilderAppMenu's dropdown skeleton (click-outside deferred a
  // tick, Escape, listeners bound only while open) + FormulaField's listbox
  // keyboard model (ArrowUp/Down roving, Enter applies). Tap-friendly rows via
  // the `coarse:` pointer variant. Token-driven only.
  //
  // PORTALED: the open panel renders at document.body with FIXED positioning
  // computed off the trigger's rect — never inside a scrollable ancestor (the
  // right aside would otherwise force scroll-within-scroll to see the list).
  // It edge-flips horizontally AND opens upward when the space below can't fit
  // the panel; any OUTER scroll / resize simply closes it (simple + honest).
  // The portal machinery is the SHARED popoverPortal module (extracted from
  // this component — MarkupToolbar's menus and FormulaField ride it too).
  import { tick } from 'svelte';
  import { portal, popoverPosition, popoverDismiss } from './popoverPortal';
  import type { PickerOption, PickerTone } from './logicOptions';

  let {
    value = '',
    options = [],
    onchange,
    onaction,
    placeholder = 'pick…',
    ariaLabel = 'Pick an option',
    disabled = false,
    mono = false,
    quiet = false,
    align = 'left',
    class: klass = '',
  }: {
    value?: string;
    options: PickerOption[];
    onchange: (_v: string) => void;
    /** Fired (with the option's value as key) when an `action` row is chosen. */
    onaction?: (_key: string) => void;
    placeholder?: string;
    ariaLabel?: string;
    disabled?: boolean;
    /** Force the trigger label mono even when the selected option isn't. */
    mono?: boolean;
    /** Reduce resting field weight; hover/focus/open still restore clear affordance. */
    quiet?: boolean;
    /** Panel edge alignment relative to the trigger. */
    align?: 'left' | 'right';
    class?: string;
  } = $props();

  let open = $state(false);
  let active = $state(0);
  let rootEl = $state<HTMLDivElement | undefined>(undefined);
  let listEl = $state<HTMLUListElement | undefined>(undefined);
  let triggerEl = $state<HTMLButtonElement | undefined>(undefined);

  const uid = $props.id();
  const panelId = `${uid}-listbox`;

  const selected = $derived(options.find((o) => o.value === value && !o.action));

  // The panel is PORTALED to document.body (fixed), so its position is computed
  // from the trigger's rect at open time. `panelStyle` carries left/right +
  // top/bottom + min-width; `openUp` drives the animation origin.
  let panelStyle = $state('');
  let openUp = $state(false);

  const PANEL_MAX_W = 304; // 19rem — matches the max-w clamp below
  const PANEL_MAX_H = 272; // max-h-64 list + p-1.5 padding + hairline borders
  const GAP = 6; // breathing room off the trigger (the old mt-1.5)

  function openPanel() {
    if (disabled) return;
    const idx = options.findIndex((o) => o.value === value);
    active = idx >= 0 ? idx : 0;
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
  function choose(o: PickerOption) {
    close();
    if (o.action) onaction?.(o.value);
    else if (o.value !== value) onchange(o.value);
    triggerEl?.focus();
  }

  async function move(delta: number) {
    if (options.length === 0) return;
    active = (active + delta + options.length) % options.length;
    await tick();
    listEl?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' });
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
      active = 0;
    } else if (e.key === 'End') {
      e.preventDefault();
      active = options.length - 1;
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const o = options[active];
      if (o) choose(o);
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      close(e.key === 'Escape');
    }
  }

  // While-open dismissal (shared popoverPortal machinery): Escape refocuses
  // the trigger; click-outside treats the portaled panel as inside; any OUTER
  // scroll / resize closes (the fixed position would go stale) while the
  // option list's own scroll does not.
  $effect(() => {
    if (!open) return;
    return popoverDismiss({
      inside: () => [rootEl, listEl],
      panel: () => listEl,
      onDismiss: (reason) => close(reason === 'escape'),
    });
  });

  const TONE: Record<PickerTone, string> = {
    info: 'bg-info/10 text-info',
    success: 'bg-success/10 text-success',
    warning: 'bg-warning/10 text-warning',
    accent: 'bg-accent/10 text-accent-strong',
    neutral: 'bg-surface-2 text-fg-muted',
  };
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
    class="flex w-full items-center gap-1.5 rounded-md border px-2 py-1 text-left text-[12.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 {open
      ? 'border-accent bg-inset/50 ring-[3px] ring-accent/15'
      : quiet
        ? 'border-transparent bg-transparent hover:border-border hover:bg-inset/30 focus-visible:border-accent focus-visible:bg-inset/50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/15'
        : 'border-border bg-inset hover:border-border-strong focus-visible:border-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/15'}"
  >
    {#if selected}
      {#if selected.computed}
        <span
          class="flex-none rounded border border-warning/30 bg-warning/10 px-1 font-mono text-[10px] leading-[1.5] text-warning"
          aria-hidden="true">∑</span
        >
      {/if}
      <span class="min-w-0 truncate text-fg {selected.mono || mono ? 'font-mono' : ''}"
        >{selected.label}</span
      >
    {:else}
      <span class="min-w-0 truncate text-fg-faint">{placeholder}</span>
    {/if}
    <svg
      class="ml-auto h-3 w-3 flex-none text-fg-faint transition-transform {open
        ? 'rotate-180'
        : ''}"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      aria-hidden="true"
    >
      <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
    </svg>
  </button>

  {#if open}
    <!-- Portaled to document.body: fixed positioning off the trigger's rect, so
         opening never forces a scroll inside the hosting panel. z above modals
         (z-[81]) — a picker can open from inside one. -->
    <ul
      bind:this={listEl}
      use:portal
      id={panelId}
      role="listbox"
      tabindex="-1"
      aria-label={ariaLabel}
      style={panelStyle}
      class="picker-panel fixed z-[100] max-h-64 w-max max-w-[min(19rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-border bg-surface p-1.5 shadow-lg {openUp
        ? 'origin-bottom'
        : 'origin-top'}"
    >
      {#each options as o, i (o.value)}
        {#if o.group && (i === 0 || options[i - 1].group !== o.group)}
          <li
            class="px-2 pb-1 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-fg-faint first:pt-1"
            aria-hidden="true"
          >
            {o.group}
          </li>
        {/if}
        {#if o.action}
          <!-- ACTION row — a designed "+" create entry, never a pickable value.
               A hairline separates the first action row from the value rows. -->
          <li class={i > 0 && !options[i - 1].action ? 'mt-1 border-t border-border pt-1' : ''}>
            <button
              type="button"
              role="option"
              data-idx={i}
              aria-selected="false"
              onmousedown={(e) => {
                e.preventDefault();
                choose(o);
              }}
              onmousemove={() => (active = i)}
              class="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors coarse:py-2.5 {i ===
              active
                ? 'bg-inset'
                : ''}"
            >
              <span
                class="flex h-4 w-4 flex-none items-center justify-center rounded border border-accent/30 bg-accent/10 text-accent"
                aria-hidden="true"
              >
                <svg
                  class="h-3 w-3"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.5"
                >
                  <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
                </svg>
              </span>
              <span class="min-w-0 truncate text-[12.5px] font-medium text-accent-strong"
                >{o.label}</span
              >
            </button>
          </li>
        {:else}
          <li>
            <button
              type="button"
              role="option"
              data-idx={i}
              aria-selected={o.value === value}
              title={o.title}
              onmousedown={(e) => {
                e.preventDefault();
                choose(o);
              }}
              onmousemove={() => (active = i)}
              class="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors coarse:py-2.5 {i ===
              active
                ? 'bg-inset'
                : ''} {o.value === value ? 'text-fg' : 'text-fg-muted'}"
            >
              {#if o.computed}
                <span
                  class="flex-none rounded border border-warning/30 bg-warning/10 px-1 font-mono text-[10px] leading-[1.5] text-warning"
                  aria-hidden="true">∑</span
                >
              {/if}
              <span class="min-w-0 truncate text-[12.5px] {o.mono ? 'font-mono' : ''}"
                >{o.label}</span
              >
              {#if o.detail}
                <span class="min-w-0 truncate font-mono text-[11px] text-fg-faint">{o.detail}</span>
              {/if}
              {#if o.badge}
                <span
                  class="ml-auto flex-none rounded px-1.5 py-px text-[10px] font-semibold {TONE[
                    o.tone ?? 'neutral'
                  ]}">{o.badge}</span
                >
              {:else if o.value === value}
                <svg
                  class="ml-auto h-3.5 w-3.5 flex-none text-accent"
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
        {/if}
      {/each}
    </ul>
  {/if}
</div>

<style>
  /* A whisper of motion on open — the same calm entrance as BuilderAppMenu.
     (transform-origin comes from origin-top / origin-bottom per flip side.) */
  .picker-panel {
    animation: pickerIn 0.1s ease-out;
  }
  @keyframes pickerIn {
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
