/* global document, navigator, setTimeout, clearTimeout */
// Docs "Copy page" button: copies the page's Markdown source so a reader can
// paste a whole docs page into an AI chat. The Markdown is embedded at build
// time in a data attribute. Loaded as an external module so the production
// CSP needs no inline hash.
const LABEL = 'Copy page';
for (const root of document.querySelectorAll('[data-copy-page]')) {
  const button = root.querySelector('button');
  const label = root.querySelector('[data-copy-page-label]');
  const status = root.querySelector('[data-copy-page-status]');
  const markdown = root.getAttribute('data-copy-page');
  if (!button || !label || !status || !markdown) continue;
  let timer;
  const show = (text) => {
    label.textContent = text;
    status.textContent = text;
    clearTimeout(timer);
    timer = setTimeout(() => {
      label.textContent = LABEL;
      status.textContent = '';
    }, 2000);
  };
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      show('Copied');
    } catch {
      show('Copy failed');
    }
  });
}
