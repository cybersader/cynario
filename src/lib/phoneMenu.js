// Phone site menu: keeps aria-expanded in sync, closes on Escape, outside tap,
// link activation or focus leaving, and returns focus to the trigger.
// Loaded as an external module so the production CSP needs no inline hash.
const menu = document.querySelector('#phone-menu');
const trigger = menu?.querySelector('summary');
const header = menu?.closest('header');
if (menu && trigger && header) {
  const fitSheet = () => {
    // The release notice above the sticky home header scrolls out of view.
    if (menu.open)
      menu.style.setProperty('--sheet-top', `${header.getBoundingClientRect().bottom}px`);
  };
  const sync = () => {
    trigger.setAttribute('aria-expanded', String(menu.open));
    fitSheet();
  };
  const close = () => {
    menu.open = false;
    trigger.focus({ preventScroll: true });
  };
  sync();
  menu.addEventListener('toggle', sync);
  document.addEventListener('keydown', (event) => {
    if (menu.open && event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  });
  document.addEventListener('click', (event) => {
    if (!menu.open || !(event.target instanceof Element)) return;
    if (!menu.contains(event.target) || event.target.closest('a[href]')) close();
  });
  document.addEventListener('focusin', (event) => {
    if (menu.open && event.target instanceof Node && !menu.contains(event.target))
      menu.open = false;
  });
  window.addEventListener('scroll', fitSheet, { passive: true });
  window.addEventListener('resize', fitSheet);
  window.matchMedia('(min-width: 1024px)').addEventListener('change', (event) => {
    if (event.matches) menu.open = false;
  });
}
