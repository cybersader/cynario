/* global document, window, URL, parent */
// Loaded only by the ordinary Player's opaque, single-slide document. The parent owns
// navigation. Send no content, coordinates, branch choice, or other key information.
(() => {
  const script = document.currentScript;
  const token = script.dataset.slideKeys;
  const hostOrigin = new URL(script.src).origin;
  const reader = document.querySelector('.slides > section > [data-slide-scroll]');
  if (!token || !reader || parent === window) return;
  // Presentation-software step keys; clickers send Page Down / Page Up.
  const linear = { Enter: 'Enter', Backspace: 'Backspace', n: 'n', N: 'n', p: 'p', P: 'p' };
  window.addEventListener('keydown', (event) => {
    const page = event.key === 'PageDown' || event.key === 'PageUp';
    // Page Down / Page Up behave like Space / Shift+Space: scroll a long slide first.
    const space = event.key === ' ' || page;
    const back = page ? event.key === 'PageUp' : event.shiftKey;
    if (
      !event.isTrusted ||
      event.defaultPrevented ||
      event.repeat ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      (event.shiftKey && event.key !== ' ') ||
      (!space &&
        !Object.hasOwn(linear, event.key) &&
        !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) ||
      // Links, buttons, summaries and fields keep their native Space and arrows.
      ![document.body, document.documentElement, reader].includes(event.target) ||
      !window.getSelection()?.isCollapsed
    )
      return;
    const vertical = reader.scrollHeight > reader.clientHeight + 1;
    if (space) {
      // Space scrolls a long slide first and moves on only at its end (Shift: its start).
      if (
        vertical &&
        (back
          ? reader.scrollTop > 1
          : reader.scrollTop + reader.clientHeight < reader.scrollHeight - 2)
      ) {
        // The reader scrolls Space natively; the overflow-hidden page would not.
        if (event.target === reader) return;
        event.preventDefault();
        reader.scrollBy({ top: (back ? -0.85 : 0.85) * reader.clientHeight });
        return;
      }
    } else if (
      // Enter, Backspace, N and P always step; the reader has no native use for them.
      !Object.hasOwn(linear, event.key) &&
      // A direction the slide itself scrolls in stays with the slide.
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight'
        ? reader.scrollWidth > reader.clientWidth + 1
        : vertical)
    )
      return;
    event.preventDefault();
    const key = page
      ? event.key
      : space
        ? event.shiftKey
          ? 'Shift+Space'
          : 'Space'
        : (linear[event.key] ?? event.key);
    parent.postMessage({ type: 'cynario:slide-arrow', key, token }, hostOrigin);
  });
})();
