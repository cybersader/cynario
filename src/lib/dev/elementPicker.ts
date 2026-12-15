/**
 * Dev-only element picker for the builder.
 *
 * ONE-CLICK: click the floating "Pick element" pill (bottom-left) to arm it, then
 * CLICK any element — its descriptor is copied to the clipboard immediately, in the
 * same format the design-catalog picker uses, so you can paste it straight into chat:
 *
 *   Selected in the builder:
 *   1. div.foo#bar "some text"  [path: section > div.a > div.foo]
 *
 *   My notes:
 *
 * It auto-disarms the instant you pick one element (one pick per arming), so you can't
 * accidentally grab another; re-arm by clicking the pill again, or press Esc to disarm
 * without picking. No multi-select / Clear / Copy steps. Dev builds only (import.meta.env.DEV)
 * — never ships to production. Mirrors scripts/catalog-server.mjs's format.
 */

let mounted = false;

function clsOf(n: Element): string {
  const c = (n as HTMLElement).className;
  if (typeof c !== 'string' || !c.trim()) return '';
  const parts = c
    .trim()
    .split(/\s+/)
    .filter((x) => x && !x.startsWith('__pk'));
  return parts.length ? '.' + parts.join('.') : '';
}

function pathOf(el: Element): string {
  const out: string[] = [];
  let n: Element | null = el;
  for (let i = 0; i < 5 && n && n.tagName; i += 1) {
    out.unshift(n.tagName.toLowerCase() + clsOf(n));
    n = n.parentElement;
  }
  return out.join(' > ');
}

function textOf(el: Element): string {
  return (el.textContent || '').trim().slice(0, 60).replace(/\s+/g, ' ');
}

function descriptorOf(el: Element): string {
  const id = (el as HTMLElement).id ? '#' + (el as HTMLElement).id : '';
  const t = textOf(el);
  return (
    el.tagName.toLowerCase() +
    id +
    clsOf(el) +
    (t ? ' "' + t + '"' : '') +
    '  [path: ' +
    pathOf(el) +
    ']'
  );
}

/** Mounts the picker (dev only). Returns a cleanup fn; a no-op in production. */
export function mountElementPicker(): () => void {
  if (mounted || typeof document === 'undefined' || !import.meta.env.DEV) return () => {};
  mounted = true;

  const style = document.createElement('style');
  style.textContent = [
    '#__pkbar{position:fixed;left:14px;bottom:14px;min-height:44px;z-index:2147483647;display:flex;gap:8px;align-items:center;',
    'background:#18181b;border:1px solid #3f3f46;border-radius:999px;padding:6px 12px;',
    'box-shadow:0 8px 22px rgba(0,0,0,.5);font:600 12px Inter,system-ui,sans-serif;color:#fff;cursor:pointer;user-select:none}',
    '#__pkbar.on{background:#0d96e9;border-color:#0d96e9}',
    '#__pkbar .dot{width:7px;height:7px;border-radius:50%;background:#52525b}',
    '#__pkbar.on .dot{background:#fff}',
    '.__pkhover{outline:2px dashed #0d96e9 !important;outline-offset:1px;cursor:crosshair !important}',
    '.__pktoast{position:fixed;left:50%;bottom:62px;transform:translateX(-50%);z-index:2147483647;',
    'background:#22c55e;color:#04210f;padding:8px 14px;border-radius:8px;font:600 13px Inter,system-ui,sans-serif}',
  ].join('');
  document.head.appendChild(style);

  const bar = document.createElement('div');
  bar.id = '__pkbar';
  bar.innerHTML = '<span class="dot"></span><span class="lbl">Pick element</span>';
  document.body.appendChild(bar);
  const label = bar.querySelector('.lbl') as HTMLElement;

  let on = false;
  let hov: Element | null = null;

  const isMine = (el: EventTarget | null): boolean =>
    el instanceof Element && (el.id === '__pkbar' || !!el.closest('#__pkbar'));

  const setOn = (v: boolean): void => {
    on = v;
    bar.classList.toggle('on', on);
    label.textContent = on ? 'Pick: ON. Click an element' : 'Pick element';
    if (!on && hov) {
      hov.classList.remove('__pkhover');
      hov = null;
    }
  };

  const toast = (msg: string): void => {
    const t = document.createElement('div');
    t.className = '__pktoast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 1400);
  };

  const onBar = (): void => setOn(!on);

  const onMove = (e: MouseEvent): void => {
    if (!on || isMine(e.target)) return;
    const t = e.target as Element;
    if (hov && hov !== t) hov.classList.remove('__pkhover');
    hov = t;
    hov.classList.add('__pkhover');
  };

  const onClick = (e: MouseEvent): void => {
    if (!on || isMine(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.target as Element;
    el.classList.remove('__pkhover');
    // Auto-disarm after a single pick so the next click doesn't grab another element;
    // re-arm by clicking the pill again. setOn(false) resets the label, dot, and hover.
    setOn(false);
    const out = 'Selected in the builder:\n1. ' + descriptorOf(el) + '\n\nMy notes: ';
    const done = (): void => toast('copied: paste into chat');
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(out).then(done, () => window.prompt('Copy this:', out));
    } else {
      window.prompt('Copy this:', out);
    }
  };

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && on) setOn(false);
  };

  bar.addEventListener('click', onBar);
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);

  return () => {
    bar.removeEventListener('click', onBar);
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    bar.remove();
    style.remove();
    mounted = false;
  };
}
