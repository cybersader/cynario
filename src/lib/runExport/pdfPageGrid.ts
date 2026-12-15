import { matchesQuery } from './pdfNav';
import { addPrintFonts } from './printFonts';

/** One printed page (or Full report section) in the grid. */
export interface GridEntry {
  /** Index into the layout's printed pages or sections. */
  readonly index: number;
  /** Page number shown on the tile, for example "Page 3". */
  readonly name: string;
  /** Scene names on this page. */
  readonly scenes: string;
  /** The page as the preview renders it. Imported into the tile's sandbox, never as markup. */
  readonly sheet: HTMLElement;
  readonly w: number;
  readonly h: number;
}

export interface PageGridOptions {
  /** The preview dialog. The grid covers it and makes the rest of it inert while open. */
  host: HTMLElement;
  /** The preview's sandboxed document: its policy, styles and classes are copied to each tile. */
  source: () => Document;
  onPick: (index: number) => void;
  /** Where focus goes when the grid closes without a pick. */
  returnFocus: () => HTMLElement | null;
}

export interface PageGrid {
  open(entries: readonly GridEntry[], current: number, noun: 'page' | 'section'): void;
  close(): void;
  isOpen(): boolean;
  destroy(): void;
}

const TILE_W = 148;
const CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

export function createPageGrid(options: PageGridOptions): PageGrid {
  const { host } = options;
  const panel = document.createElement('div');
  panel.className = 'pdf-grid';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'pdf-grid-heading');
  panel.innerHTML = `<div class="pdf-grid-head"><h3 id="pdf-grid-heading">Pages</h3><button type="button" class="pdf-grid-close" data-grid-close>Close</button></div>
    <label class="pdf-grid-search"><span>Search</span><input type="search" data-grid-search autocomplete="off" spellcheck="false" placeholder="Scene name or text on the page"></label>
    <p class="pdf-grid-count" data-grid-count aria-live="polite"></p>
    <ul class="pdf-grid-list" data-grid-list></ul>`;
  host.append(panel);
  const search = panel.querySelector<HTMLInputElement>('[data-grid-search]')!;
  const list = panel.querySelector<HTMLUListElement>('[data-grid-list]')!;
  const count = panel.querySelector<HTMLElement>('[data-grid-count]')!;
  const heading = panel.querySelector<HTMLElement>('#pdf-grid-heading')!;
  let tiles: { item: HTMLLIElement; button: HTMLButtonElement; text: string }[] = [];
  let observer: IntersectionObserver | undefined;
  let made: HTMLElement[] = [];
  let noun: 'page' | 'section' = 'page';

  function draw(entry: GridEntry, holder: HTMLElement) {
    if (holder.dataset.drawn) return;
    holder.dataset.drawn = '';
    const src = options.source();
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-same-origin');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.title = '';
    const scale = TILE_W / entry.w;
    frame.style.width = `${entry.w}px`;
    frame.style.height = `${entry.h}px`;
    frame.style.transform = `scale(${scale})`;
    holder.append(frame);
    const doc = frame.contentDocument;
    if (!doc) return;
    // Policy before any page node arrives, as in the preview itself.
    const meta = doc.createElement('meta');
    meta.httpEquiv = 'Content-Security-Policy';
    meta.content = CSP;
    doc.head.append(meta);
    for (const style of src.head.querySelectorAll('style')) {
      const copy = doc.createElement('style');
      copy.textContent = style.textContent;
      doc.head.append(copy);
    }
    const flat = doc.createElement('style');
    flat.textContent =
      'html,body{overflow:hidden;background:white}body .sheet{margin:0;box-shadow:none}';
    doc.head.append(flat);
    doc.documentElement.style.cssText = src.documentElement.style.cssText;
    if (src.documentElement.dataset.runKind)
      doc.documentElement.dataset.runKind = src.documentElement.dataset.runKind;
    doc.body.className = src.body.className.replace(/\bauthorized-print\b/g, '').trim();
    doc.body.append(doc.importNode(entry.sheet, true));
    if (frame.contentWindow) void addPrintFonts(frame.contentWindow);
  }

  function filter() {
    const query = search.value.trim();
    let shown = 0;
    for (const tile of tiles) {
      const hit = matchesQuery(tile.text, query);
      tile.item.hidden = !hit;
      if (hit) shown++;
    }
    const plural = noun === 'page' ? 'pages' : 'sections';
    count.textContent = !query
      ? `${tiles.length} ${tiles.length === 1 ? noun : plural}`
      : shown
        ? `${shown} of ${tiles.length} ${plural} match`
        : `No ${plural} match "${query}".`;
  }

  function clear() {
    observer?.disconnect();
    observer = undefined;
    // Drop the tile documents so no copy of the pages outlives the grid.
    list.replaceChildren();
    tiles = [];
  }

  function close() {
    if (panel.hidden) return;
    panel.hidden = true;
    clear();
    search.value = '';
    for (const el of made) el.inert = false;
    made = [];
    options.returnFocus()?.focus();
  }

  function open(entries: readonly GridEntry[], current: number, unit: 'page' | 'section') {
    clear();
    noun = unit;
    heading.textContent = unit === 'page' ? 'Pages' : 'Sections';
    search.setAttribute(
      'aria-label',
      unit === 'page' ? 'Search pages by scene name or text' : 'Search sections by text'
    );
    if (typeof IntersectionObserver !== 'undefined')
      observer = new IntersectionObserver(
        (seen) => {
          for (const e of seen) {
            if (!e.isIntersecting) continue;
            const i = Number((e.target as HTMLElement).dataset.tile);
            draw(entries[i], e.target as HTMLElement);
            observer?.unobserve(e.target);
          }
        },
        { root: list, rootMargin: '400px 0px' }
      );
    for (const [i, entry] of entries.entries()) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pdf-tile';
      button.dataset.gridPage = String(entry.index);
      if (entry.index === current) button.setAttribute('aria-current', 'page');
      const label = [entry.name, entry.scenes].filter(Boolean).join(', ');
      button.setAttribute('aria-label', label);
      const thumb = document.createElement('span');
      thumb.className = 'pdf-tile-thumb';
      thumb.dataset.tile = String(i);
      thumb.style.aspectRatio = `${entry.w} / ${entry.h}`;
      const name = document.createElement('span');
      name.className = 'pdf-tile-name';
      const b = document.createElement('b');
      b.textContent = entry.name;
      name.append(b);
      if (entry.scenes) {
        const s = document.createElement('span');
        s.textContent = entry.scenes;
        name.append(s);
      }
      button.append(thumb, name);
      button.onclick = () => {
        close();
        options.onPick(entry.index);
      };
      item.append(button);
      list.append(item);
      tiles.push({
        item,
        button,
        text: `${entry.name} ${entry.scenes} ${entry.sheet.textContent ?? ''}`,
      });
      if (observer) observer.observe(thumb);
      else draw(entry, thumb);
    }
    // Everything else in the preview waits until the grid closes.
    made = Array.from(host.children).filter(
      (el): el is HTMLElement => el !== panel && el instanceof HTMLElement && !el.inert
    );
    for (const el of made) el.inert = true;
    panel.hidden = false;
    filter();
    search.focus();
    tiles
      .find((t) => t.button.hasAttribute('aria-current'))
      ?.button.scrollIntoView?.({ block: 'nearest' });
  }

  search.addEventListener('input', filter);
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    // Enter in the search box opens the first match.
    event.preventDefault();
    tiles.find((t) => !t.item.hidden)?.button.click();
  });
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      // Close the grid only; the preview stays open.
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const target = event.target as HTMLElement;
    if (!target.matches('.pdf-tile')) return;
    const visible = tiles.filter((t) => !t.item.hidden).map((t) => t.button);
    const at = visible.indexOf(target as HTMLButtonElement);
    const across = Math.max(
      1,
      Math.round(list.clientWidth / Math.max(1, target.parentElement?.offsetWidth ?? 1))
    );
    const step: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: across,
      ArrowUp: -across,
    };
    if (event.key in step) {
      event.preventDefault();
      visible[Math.min(visible.length - 1, Math.max(0, at + step[event.key]))]?.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      (event.key === 'Home' ? visible[0] : visible.at(-1))?.focus();
    }
  });
  panel.querySelector<HTMLButtonElement>('[data-grid-close]')!.onclick = close;

  return {
    open,
    close,
    isOpen: () => !panel.hidden,
    destroy() {
      clear();
      panel.remove();
    },
  };
}
