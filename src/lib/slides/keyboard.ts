import type { SlidesDirection } from './presenterAdapter';

// A touch reader, not a width breakpoint: compact desktop windows stay keyboard-first.
export const SLIDES_TOUCH_QUERY =
  '(pointer: coarse) and (max-width: 64rem), (pointer: coarse) and (max-height: 38rem)';

export type SlidesKeyboardAction = SlidesDirection | 'previous' | 'next';

export function slideOverlayOpen(): boolean {
  return [
    ...document.querySelectorAll<HTMLElement>(
      'dialog[open], [role="dialog"], [role="alertdialog"], [data-popover-panel], details[data-slide-shortcuts][open]'
    ),
  ].some(
    (el) =>
      !el.closest('[hidden], [inert]') &&
      getComputedStyle(el).display !== 'none' &&
      getComputedStyle(el).visibility !== 'hidden'
  );
}

const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
/** Presentation-software step keys (PowerPoint, Keynote, Google Slides, clickers).
 * Each reveals the next build step first, then moves to the next slide. */
const LINEAR_KEYS: Record<string, 'previous' | 'next'> = {
  PageDown: 'next',
  PageUp: 'previous',
  Enter: 'next',
  Backspace: 'previous',
  n: 'next',
  N: 'next',
  p: 'previous',
  P: 'previous',
};
/** Keys that never activate a focused button, so they also work from the trusted
 * slide-navigation buttons. Space, Enter and Backspace keep their native meaning there. */
const NON_ACTIVATING = new Set([...ARROWS, 'PageDown', 'PageUp', 'n', 'N', 'p', 'P']);

/** Arrows, Space / Shift+Space, Page Down / Page Up, Enter, Backspace, N and P can be
 * page shortcuts, only on the document or an explicit trusted focus stop. Arrows,
 * Page keys, N and P also work from the trusted slide-navigation buttons; Space and
 * Enter never do, so they keep activating a focused button, link or choice. */
export function slidesKeyboardAction(
  event: KeyboardEvent,
  pageShortcut = false
): SlidesKeyboardAction | null {
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    (event.shiftKey && event.key !== ' ')
  )
    return null;
  const space = event.key === ' ';
  if (!space && !ARROWS.includes(event.key) && !Object.hasOwn(LINEAR_KEYS, event.key)) return null;
  if (pageShortcut) {
    const target = event.target;
    if (
      !(target instanceof HTMLElement) ||
      target.isContentEditable ||
      target.closest('[contenteditable], [inert]')
    )
      return null;
    if (
      !target.matches(
        NON_ACTIVATING.has(event.key)
          ? 'body, html, [data-slide-key-target], [data-slides-navigation] button, button[data-slide-select]'
          : 'body, html, [data-slide-key-target]'
      )
    )
      return null;
    // A trusted focus stop that is itself a control keeps Enter and Backspace.
    if (
      (event.key === 'Enter' || event.key === 'Backspace') &&
      target.matches('button, a[href], input, select, textarea, summary, [role="button"]')
    )
      return null;
  } else if (event.currentTarget !== event.target) return null;
  if (slideOverlayOpen()) return null;
  switch (event.key) {
    case 'ArrowLeft':
      return 'left';
    case 'ArrowRight':
      return 'right';
    case 'ArrowUp':
      return 'up';
    case 'ArrowDown':
      return 'down';
    case ' ':
      return event.shiftKey ? 'previous' : 'next';
    default:
      return LINEAR_KEYS[event.key] ?? null;
  }
}

/** Move focus, never choose. Enter and pointer activation use the existing choice handler. */
export function bindDecisionArrowFocus(scope: HTMLElement, selector: string): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (
      !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) ||
      e.defaultPrevented ||
      e.isComposing ||
      e.repeat ||
      e.shiftKey ||
      e.metaKey ||
      e.altKey ||
      e.ctrlKey ||
      slideOverlayOpen()
    )
      return;
    const t = e.target;
    if (
      !(t instanceof HTMLElement) ||
      t.isContentEditable ||
      t.closest('[contenteditable], [inert]')
    )
      return;
    const choices = Array.from(scope.querySelectorAll<HTMLElement>(selector)).filter(
      (el) =>
        !el.matches(':disabled,[aria-disabled="true"]') &&
        !el.closest('[hidden],[inert]') &&
        el.getClientRects().length &&
        getComputedStyle(el).visibility !== 'hidden'
    );
    const i = choices.indexOf(t);
    if (!choices.length) return;
    // Outside the choices, ↑/↓ keep scrolling the page so unread text stays reachable;
    // only ←/→ enter the choice group. Within it, all four arrows move focus.
    if (
      i < 0 &&
      (!t.matches('body,html,[data-slide-key-target]') ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown')
    )
      return;
    const forward = e.key === 'ArrowRight' || e.key === 'ArrowDown';
    const target =
      choices[
        i < 0
          ? forward
            ? 0
            : choices.length - 1
          : Math.max(0, Math.min(choices.length - 1, i + (forward ? 1 : -1)))
      ];
    e.preventDefault();
    target.focus();
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
