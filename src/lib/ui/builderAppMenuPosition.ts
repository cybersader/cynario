import { popoverPosition, type PopoverPlacement } from './popoverPortal';

/** Measured menu placement; other popovers retain their existing sizing policy. */
export function builderAppMenuPosition(
  trigger: DOMRect,
  measured: { width: number; height: number }
): PopoverPlacement & { availableHeight: number } {
  const gap = 6;
  const margin = 8;
  const placement = popoverPosition(trigger, {
    maxWidth: measured.width,
    maxHeight: measured.height,
    measured,
    gap,
    align: 'left',
  });
  // Clamp the anchor as well as the height when a trigger is partially offscreen.
  const edge = placement.openUp
    ? Math.max(margin, Math.min(window.innerHeight - margin, trigger.top - gap))
    : Math.max(margin, Math.min(window.innerHeight - margin, trigger.bottom + gap));
  const available = placement.openUp ? edge - margin : window.innerHeight - edge - margin;
  // Let a compact page overlap its anchor before losing an action offscreen.
  const inset = Math.max(
    margin,
    Math.min(
      placement.openUp ? window.innerHeight - edge : edge,
      window.innerHeight - margin - measured.height
    )
  );
  const vertical = `${placement.openUp ? 'bottom' : 'top'}: ${inset}px;`;
  return {
    openUp: placement.openUp,
    availableHeight: available,
    style: placement.style.replace(/(?:top|bottom):[^;]+;/, vertical),
  };
}
