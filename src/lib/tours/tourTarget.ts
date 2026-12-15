export interface ResolvedTourTarget {
  element: HTMLElement;
  rect: DOMRect;
  inViewport: boolean;
}

function rectIsUsable(rect: DOMRect): boolean {
  return (
    Number.isFinite(rect.top) &&
    Number.isFinite(rect.left) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

export function tourTargetIsInViewport(rect: DOMRect): boolean {
  if (typeof window === 'undefined') return false;
  return (
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < window.innerHeight &&
    rect.left < window.innerWidth
  );
}

function isRenderedTarget(element: HTMLElement, rect: DOMRect): boolean {
  if (!element.isConnected || !rectIsUsable(rect)) return false;
  if (element.closest('[hidden], [aria-hidden="true"]')) return false;
  if ('disabled' in element && element.disabled === true) return false;
  if (element.getAttribute('aria-disabled') === 'true') return false;

  const style = getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
}

/**
 * Resolve the live, actionable element for a tour anchor.
 *
 * Responsive layouts can keep more than one copy of an affordance in the DOM,
 * with all but one hidden. A selector match is therefore not enough: prefer the
 * rendered candidate that is already in the viewport, then any rendered
 * candidate that can be scrolled into view.
 */
export function resolveTourTarget(
  anchor: string,
  root: ParentNode = document
): ResolvedTourTarget | null {
  const candidates = Array.from(root.querySelectorAll<HTMLElement>('[data-tour]'))
    .filter((element) => element.dataset.tour === anchor)
    .map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        element,
        rect,
        inViewport: tourTargetIsInViewport(rect),
      };
    })
    .filter((candidate) => isRenderedTarget(candidate.element, candidate.rect));

  return candidates.find((candidate) => candidate.inViewport) ?? candidates[0] ?? null;
}
