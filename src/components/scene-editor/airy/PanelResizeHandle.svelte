<script lang="ts">
  // Slim grab handle on a panel's shared border. Pointer-capture drag resize
  // (direct width, no transitions ⇒ no jank), double-click reset, and the ARIA
  // window-splitter keyboard pattern (arrows nudge, Home/End = min/max, Enter
  // collapses). A quiet hover-revealed chevron collapses the panel to its rail.
  // Bare chrome by design: the resting hairline is the panel's own border; this
  // handle only tints/widens it on hover, focus, or drag. No visible labels —
  // aria/title only.
  let {
    label,
    side,
    orientation = 'vertical',
    min,
    max,
    value = null,
    measure,
    onresize,
    oncommit,
    onreset,
    oncollapse,
    collapseLabel = 'Collapse panel',
    class: cls = '',
  }: {
    /** Accessible name for the separator, e.g. "Resize the Explorer". */
    label: string;
    /** Which side of the handle the resized panel sits on. For a horizontal
        handle, 'right' = the resized panel is BELOW (grows on drag-up). */
    side: 'left' | 'right';
    /** Drag axis. 'vertical' (default) resizes width; 'horizontal' resizes
        height — today's width callers pass nothing and stay vertical. */
    orientation?: 'vertical' | 'horizontal';
    min: number;
    /** Upper clamp — a thunk so container-relative maxima stay fresh. */
    max: () => number;
    /** The explicit width if one is set (null = the panel's CSS default). */
    value?: number | null;
    /** The panel's effective width right now (drag/nudge base when unset). */
    measure: () => number;
    /** Apply a clamped width live during a drag — no persistence. */
    onresize: (_px: number) => void;
    /** Persist the final width (drag end / keyboard nudge). */
    oncommit: (_px: number) => void;
    /** Double-click → back to the default width. */
    onreset: () => void;
    /** Collapse the panel to its slim rail (also Enter on the separator). */
    oncollapse?: () => void;
    collapseLabel?: string;
    class?: string;
  } = $props();

  const KEY_STEP = 16;
  /** Pointer travel (px) before a press counts as a drag — a no-move click
      must NOT commit the measured width (it would silently pin the responsive
      CSS default, e.g. 40%, to a px value). */
  const DRAG_THRESHOLD = 3;

  const isHorizontal = $derived(orientation === 'horizontal');
  /** The along-axis pointer coordinate: clientY for a horizontal (height) drag,
      clientX for the default vertical (width) drag. */
  function coordOf(e: { clientX: number; clientY: number }): number {
    return orientation === 'horizontal' ? e.clientY : e.clientX;
  }

  let dragging = $state(false);
  let moved = false;
  let startX = 0;
  let startWidth = 0;
  let dragMax = 0;

  // ARIA current/max — max() and measure() read layout (not reactive), so a
  // render-time expression goes stale. Sample them when interaction starts
  // (focus / pointerdown / keydown); `value` itself stays reactive.
  let ariaMax = $state<number | null>(null);
  let ariaMeasured = $state<number | null>(null);
  function refreshAria(): void {
    ariaMax = Math.max(min, max());
    ariaMeasured = Math.round(measure());
  }

  function clamp(px: number, hi: number): number {
    const top = Math.max(min, hi);
    return Math.min(top, Math.max(min, Math.round(px)));
  }
  /** Current width to nudge/drag from — the explicit value, else measured. */
  function base(): number {
    return value ?? measure();
  }
  function dragWidth(coord: number): number {
    const dx = coord - startX;
    return clamp(startWidth + (side === 'left' ? dx : -dx), dragMax);
  }

  function handlePointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    e.preventDefault();
    dragging = true;
    moved = false;
    startX = coordOf(e);
    startWidth = base();
    dragMax = max();
    ariaMax = Math.max(min, dragMax);
    ariaMeasured = Math.round(startWidth);
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* environments without pointer capture (jsdom) — drag still works */
    }
    // Keep the resize cursor + suppress text selection for the whole drag,
    // wherever the pointer wanders.
    document.body.style.cursor = isHorizontal ? 'row-resize' : 'col-resize';
    document.body.style.userSelect = 'none';
  }
  function handlePointerMove(e: PointerEvent): void {
    if (!dragging) return;
    if (!moved && Math.abs(coordOf(e) - startX) < DRAG_THRESHOLD) return;
    moved = true;
    onresize(dragWidth(coordOf(e)));
  }
  function endDrag(e: PointerEvent): void {
    if (!dragging) return;
    dragging = false;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    // A release without real movement is a no-op — never pin the default.
    if (moved) oncommit(dragWidth(coordOf(e)));
  }

  function handleKeydown(e: KeyboardEvent): void {
    const hi = max();
    ariaMax = Math.max(min, hi);
    ariaMeasured = Math.round(base());
    // The "grow" arrow is Up for a horizontal handle, Left for a vertical one
    // (both toward the near edge of a side='right' panel); the opposite shrinks.
    const growKey = isHorizontal ? 'ArrowUp' : 'ArrowLeft';
    const shrinkKey = isHorizontal ? 'ArrowDown' : 'ArrowRight';
    let next: number | null = null;
    if (e.key === growKey) next = base() + (side === 'left' ? -KEY_STEP : KEY_STEP);
    else if (e.key === shrinkKey) next = base() + (side === 'left' ? KEY_STEP : -KEY_STEP);
    else if (e.key === 'Home') next = min;
    else if (e.key === 'End') next = hi;
    else if (e.key === 'Enter' && oncollapse) {
      e.preventDefault();
      oncollapse();
      return;
    }
    if (next === null) return;
    e.preventDefault();
    oncommit(clamp(next, hi));
  }
</script>

<!-- Focusable separator = the ARIA window-splitter widget (a11y checkers treat
     `separator` as static, but the focusable variant is the standard pattern). -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  role="separator"
  tabindex="0"
  aria-orientation={orientation}
  aria-label={label}
  aria-valuemin={min}
  aria-valuemax={ariaMax ?? Math.max(min, max())}
  aria-valuenow={value ?? ariaMeasured ?? undefined}
  title={label}
  class="group relative z-[61] flex-none touch-none focus:outline-none {isHorizontal
    ? '-my-[3px] h-[7px] w-full cursor-row-resize'
    : '-mx-[3px] w-[7px] cursor-col-resize'} {cls}"
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={endDrag}
  onpointercancel={endDrag}
  ondblclick={onreset}
  onkeydown={handleKeydown}
  onfocus={refreshAria}
>
  <!-- hairline tint — invisible at rest (the panel border is the hairline) -->
  <span
    class="pointer-events-none absolute transition-colors {isHorizontal
      ? 'inset-x-0 top-1/2 h-[3px] -translate-y-1/2'
      : 'inset-y-0 left-1/2 w-[3px] -translate-x-1/2'} {dragging
      ? 'bg-accent/50'
      : 'bg-transparent group-hover:bg-accent/30 group-focus-visible:bg-accent/40'}"
    aria-hidden="true"
  ></span>
  {#if oncollapse}
    <button
      type="button"
      aria-label={collapseLabel}
      title={collapseLabel}
      onpointerdown={(e) => e.stopPropagation()}
      ondblclick={(e) => e.stopPropagation()}
      onclick={oncollapse}
      class="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-surface text-fg-faint opacity-0 shadow-sm transition-opacity hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 {isHorizontal
        ? 'h-[15px] w-9'
        : 'h-9 w-[15px]'}"
    >
      <svg class="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        {#if isHorizontal}
          <!-- collapse the panel below → chevron down -->
          <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
        {:else if side === 'left'}
          <path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" />
        {:else}
          <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
        {/if}
      </svg>
    </button>
  {/if}
</div>
