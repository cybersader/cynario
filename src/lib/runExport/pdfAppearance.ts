/** Constant UI only. User-entered stamps are inserted into the page as text nodes. */
export const pageSetupControls = `<details class="pdf-setup" data-setup><summary><svg class="pdf-caret" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg><span>Page setup</span> <span class="pdf-setup-summary" data-setup-summary></span></summary><div class="pdf-setup-grid">
<label data-paper-only>Paper size<select aria-label="Paper size" data-size></select></label>
<label data-shape-only>Slide shape<select aria-label="Slide shape" data-shape><option value="wide">16:9</option><option value="classic">4:3</option></select></label>
<label data-paper-only>Orientation<select aria-label="Paper orientation" data-orientation><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
<label>Margins<select aria-label="Margins" data-margin><option value="normal">Normal</option><option value="narrow">Narrow</option><option value="wide">Wide</option><option value="none">None</option></select></label>
<label>Colour<select aria-label="Colour" data-colour><option value="colour">Colour</option><option value="gray">Grayscale</option><option value="ink">No backgrounds</option></select></label>
</div><details class="pdf-stamps"><summary><svg class="pdf-caret" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>Header and footer text</summary><div class="pdf-setup-grid"><label>Header text<input data-header maxlength="100" placeholder="Optional"></label><label>Footer text<input data-footer maxlength="100" placeholder="Optional"></label></div></details></details>`;

export const MARGINS: Readonly<Record<string, number>> = {
  normal: 48,
  narrow: 24,
  wide: 72,
  none: 0,
};

export function applyAppearance(dialog: HTMLElement, body: HTMLElement) {
  const value = (s: string) =>
    dialog.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-${s}]`)!.value;
  const margin = MARGINS[value('margin')] ?? 48;
  body.style.setProperty('--pad', `${margin}px`);
  const colour = value('colour');
  body.classList.toggle('monochrome', colour === 'gray');
  body.classList.toggle('no-decoration', colour === 'ink');
  return {
    margin,
    colour,
    header: value('header').trim(),
    footer: value('footer').trim(),
  };
}

/** Convert SVG paints rather than filtering the entire printed figure (which rasterizes labels). */
export function grayscaleFigures(sheet: HTMLElement) {
  const win = sheet.ownerDocument.defaultView;
  if (!win) return;
  for (const el of sheet.querySelectorAll<SVGElement>('svg,svg *')) {
    const style = win.getComputedStyle(el);
    for (const key of ['fill', 'stroke', 'stop-color', 'color']) {
      const match = /^rgba?\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\s*\)$/.exec(
        style.getPropertyValue(key)
      );
      if (match) {
        const y = Math.round(
          0.2126 * Number(match[1]) + 0.7152 * Number(match[2]) + 0.0722 * Number(match[3])
        );
        el.style.setProperty(key, `rgba(${y},${y},${y},${match[4] ?? 1})`);
      }
    }
  }
}
