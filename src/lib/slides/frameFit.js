/* global document, window, URL, getComputedStyle, parent, requestAnimationFrame, ResizeObserver */
// Ordinary compatible touch briefing only. Report the intrinsic box, not the
// scrollport: its scrollHeight can never be smaller than the current frame.
(() => {
  const script = document.currentScript;
  const token = script?.dataset.slideFit;
  if (!/^[0-9a-f]{32}$/.test(token ?? '') || window.parent === window) return;
  const hostOrigin = new URL(script.src).origin;
  if (hostOrigin === 'null') return;
  const scroll = document.querySelector('.slides > section > [data-slide-scroll]');
  const content = scroll?.firstElementChild;
  if (!content || !window.ResizeObserver) return;
  let previous = 0;
  let queued = false;
  const measure = () => {
    queued = false;
    if (document.readyState !== 'complete') return; // Host accepts only its first loaded document.
    const { width, height } = content.getBoundingClientRect();
    if (!(width > 0 && height > 0)) return; // hidden / not yet laid out
    const style = getComputedStyle(scroll);
    const pixels = Math.min(
      32768,
      Math.ceil(height + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom))
    );
    if (!Number.isSafeInteger(pixels) || pixels <= 0 || pixels === previous) return;
    previous = pixels;
    parent.postMessage({ type: 'cynario:slide-height', token, height: pixels }, hostOrigin);
  };
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(measure);
  };
  const observer = new ResizeObserver(schedule);
  observer.observe(content);
  window.addEventListener('load', schedule, { once: true });
  window.addEventListener('resize', schedule);
  document.addEventListener('load', schedule, true);
  document.fonts?.ready.then(schedule);
  document.fonts?.addEventListener('loadingdone', schedule);
  schedule();
})();
