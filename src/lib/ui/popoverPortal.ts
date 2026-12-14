/**
 * Shared PORTALED-POPOVER machinery — extracted from LogicPicker (the proven
 * pattern). An anchored panel that renders at document.body with FIXED
 * positioning computed off its trigger's rect is immune to `overflow-hidden`
 * ancestors and scroll-within-scroll traps; it clamps to the VIEWPORT, never
 * to its host column. Three pieces, composed by each popover component:
 *
 *   • `portal`          — Svelte action: move the panel node to document.body
 *                         for the panel's open lifetime,
 *   • `popoverPosition` — the fixed left/right + top/bottom style off the
 *                         trigger rect, with a horizontal edge-flip when the
 *                         requested side can't fit and an upward open when
 *                         the space below is shorter than the panel,
 *   • `popoverDismiss`  — the while-open listener set: Escape, outer scroll
 *                         (the panel's own scroll is filtered out), resize,
 *                         and click-outside that treats the portaled panel as
 *                         INSIDE (it is no longer a DOM child of the trigger).
 */

/** Move the panel node to document.body for the panel's open lifetime. */
export function portal(node: HTMLElement): { destroy: () => void } {
  document.body.appendChild(node);
  return { destroy: () => node.remove() };
}

export interface PopoverPositionOpts {
  /** The panel's widest rendered case, px (drives the horizontal edge-flip). */
  maxWidth: number;
  /** The panel's tallest rendered case, px (drives the upward open). */
  maxHeight: number;
  /** Breathing room off the trigger, px (the old `mt-1.5`). */
  gap?: number;
  /** Requested panel edge alignment relative to the trigger. */
  align?: 'left' | 'right';
  /** Tie the panel's width to the trigger's: `min-width` (listbox triggers
   *  read as fields) or exact `width` (an autocomplete under an input). */
  matchWidth?: 'min' | 'exact';
  /**
   * The panel's ALREADY-RENDERED box, when the caller can measure it (a second
   * positioning pass after mount). `maxWidth`/`maxHeight` are px LITERALS, so a
   * panel sized in rem (`w-[22rem]`, `max-w-[calc(100vw-1rem)]`) is larger than
   * predicted at enlarged browser text — the clamp then reserves too little
   * room and the real box overruns the viewport edge. Measured dimensions are
   * the real ones, so they replace the prediction outright: the width is not
   * re-shrunk by the predicted `vw - 32` allowance (the element's own max-width
   * already resolved), only floored into the viewport with the same 8px margin.
   */
  measured?: { width: number; height: number };
}

export interface PopoverPlacement {
  /** Inline style: `left|right` + `top|bottom` (+ width tie-in). */
  style: string;
  /** True when the panel opens upward — drives the animation origin. */
  openUp: boolean;
}

/** Fixed position for a body-portaled panel, computed off the trigger rect. */
export function popoverPosition(
  r: DOMRect | undefined,
  { maxWidth, maxHeight, gap = 6, align = 'left', matchWidth, measured }: PopoverPositionOpts
): PopoverPlacement {
  if (!r || typeof window === 'undefined') return { style: '', openUp: false };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // Real box when the caller measured one, predicted maxima otherwise.
  const w = measured ? Math.min(measured.width, vw - 16) : Math.min(maxWidth, vw - 32);
  const h = measured ? measured.height : maxHeight;
  // Horizontal: honor `align`, edge-flip when the requested side can't fit the
  // panel's widest case — e.g. a left-aligned panel opening from a trigger
  // near the right edge of a 375px screen. The offset is then CAPPED so even a
  // panel wider than the space on the flipped side (a mid-row trigger + a wide
  // grid panel on a phone) stays fully inside the viewport.
  let anchorRight = align === 'right';
  if (anchorRight && r.right - w < 16) anchorRight = false;
  else if (!anchorRight && r.left + w > vw - 16) anchorRight = true;
  const xCap = Math.max(8, vw - w - 8);
  const x = anchorRight
    ? `right: ${Math.min(Math.max(8, vw - r.right), xCap)}px;`
    : `left: ${Math.min(Math.max(8, r.left), xCap)}px;`;
  // Vertical flip: open upward when the space below can't fit the panel and
  // above has more room.
  const below = vh - r.bottom;
  const openUp = below < h + gap && r.top > below;
  const y = openUp ? `bottom: ${vh - r.top + gap}px;` : `top: ${r.bottom + gap}px;`;
  const width =
    matchWidth === 'min'
      ? ` min-width: ${r.width}px;`
      : matchWidth === 'exact'
        ? ` width: ${r.width}px;`
        : '';
  return { style: `${x} ${y}${width}`, openUp };
}

export type PopoverDismissReason = 'escape' | 'outside' | 'scroll' | 'resize';

export interface PopoverDismissOpts {
  /** Nodes that count as INSIDE for click-outside — the trigger's wrapper AND
   *  the portaled panel (which is not a DOM child of the trigger anymore). */
  inside: () => Array<Node | null | undefined>;
  /** The portaled panel — its OWN scrolling (wheel / keyboard scrollIntoView)
   *  must not dismiss; any outer scroll does (the fixed position goes stale). */
  panel?: () => HTMLElement | null | undefined;
  onDismiss: (reason: PopoverDismissReason) => void;
}

let openPopoverCount = 0;

/**
 * Bind the while-open dismissal listeners; returns the unbind cleanup (return
 * it from the caller's `$effect`). The outside-click listener is deferred a
 * tick so the opening click can't immediately close the panel (BuilderAppMenu
 * pattern).
 */
export function popoverDismiss({ inside, panel, onDismiss }: PopoverDismissOpts): () => void {
  const onKeydown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') onDismiss('escape');
  };
  const onScroll = (e: Event) => {
    const t = e.target as Node | null;
    const p = panel?.();
    if (t && p && (t === p || p.contains(t))) return;
    onDismiss('scroll');
  };
  const onResize = () => onDismiss('resize');
  const onClick = (e: MouseEvent) => {
    const t = e.target as Node;
    // A setting may remove its Reset button before this window listener runs.
    // The event path still identifies the panel where the click started.
    const path = e.composedPath();
    if (inside().some((n) => n && (path.includes(n) || n.contains(t)))) return;
    onDismiss('outside');
  };
  // An iframe would consume the click before its host could dismiss the panel.
  const root = document.documentElement;
  root.dataset.popoverOpen = String(++openPopoverCount);
  let active = true;
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', onResize);
  const timer = setTimeout(() => window.addEventListener('click', onClick), 0);
  return () => {
    if (!active) return;
    active = false;
    if (--openPopoverCount) root.dataset.popoverOpen = String(openPopoverCount);
    else delete root.dataset.popoverOpen;
    clearTimeout(timer);
    window.removeEventListener('keydown', onKeydown);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('click', onClick);
  };
}
