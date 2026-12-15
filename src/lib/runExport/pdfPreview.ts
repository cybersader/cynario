import { siteHooks } from '@/lib/telemetry/siteHooks';
import { printWithTitle, type PrintJob } from './printWithTitle';
import visualStyles from './staticReportVisual.css?inline';
import mapStyles from './runNarrativeMap.css?inline';
import paperStyles from './pdfPreviewPaper.css?inline';
import { allStageCss } from './stageThemeCss';
import './pdfPreview.css';
import { applyAppearance, grayscaleFigures, pageSetupControls } from './pdfAppearance';
import { addPrintFonts } from './printFonts';
import {
  authoredItems,
  notesPages,
  paperPlayPages,
  slideAuditPages,
  slidePages,
  type NavUnit,
  type PagedLayout,
  type PagedResult,
  type PageSettings,
  type SlideSource,
} from './pdfPages';
import { BUILD_MODES, type BuildMode, type SlideAuditModel } from './slideAudit';
import {
  pageCaption,
  pageCounter,
  pageStops,
  sameStops,
  stopForPage,
  type StepUnit,
} from './pdfNav';
import { createPageGrid, type GridEntry } from './pdfPageGrid';
import type { PaperScene } from '@/lib/scenarioHome/paperPlay';

export type Layout = PagedLayout | 'readable';
export const LAYOUT_NAMES: Readonly<Record<Layout, string>> = {
  audit: 'Slide audit',
  slides: 'One slide per page',
  notes: 'Slides and notes',
  readable: 'Full report',
  paper: 'Play on paper',
};

/** A saved run: its redacted slide model, plus which facilitator additions exist. */
export interface RunPdfSource {
  readonly model: SlideAuditModel;
  /** "Run 7c4a92, exported Dec 7, 2026" */
  readonly footLeft: string;
  readonly mapAvailable: boolean;
  readonly unvisitedAvailable: boolean;
  readonly mapInitially: boolean;
  /** The unvisited appendix lists titles only, so the run summary can stand in for it. */
  readonly unvisitedTitlesOnly: boolean;
}

export interface PdfPreviewOptions {
  title: string;
  /** Second header line, for example "Harbor drill, presented Sat, Dec 5, 2026". */
  subtitle?: string;
  fileStem: string;
  scope: string;
  /** Saved runs: enables Slide audit and the run layouts. */
  run?: RunPdfSource;
  /** Authored pages without a run (one element per Scene or slide page). */
  presentation?: readonly HTMLElement[];
  /** Public authored surfaces and routing only. Never supplied by a saved run. */
  paperScenes?: readonly PaperScene[];
  /** Full report sections. Map and appendix sections carry `data-pdf-extra`. */
  readable: readonly HTMLElement[];
  /** Notes aligned to `presentation`, supplied only by a consented copy. */
  handoutNotes?: readonly string[];
  /** Authored exports exclude private notes unless the owner separately confirms that transfer. */
  requestHandoutNotes?: () => Promise<readonly string[] | null>;
  initialLayout?: Layout;
  /** Where focus returns on close. The element that opened the preview may be gone by then. */
  returnFocus?: () => HTMLElement | null | undefined;
  isCurrent?: () => boolean;
  onEnd?: () => void;
}

let active: PrintJob | undefined;
const PAPER = {
  a4: [794, 1123],
  letter: [816, 1056],
  legal: [816, 1344],
} as const;
const SLIDE = { wide: [1280, 720], classic: [1024, 768] } as const;
const PAPER_NAMES: Record<string, string> = { a4: 'A4', letter: 'US Letter', legal: 'US Legal' };
const DESCRIPTIONS: Record<Layout, string> = {
  audit: 'Run summary, then every scene with its slides.',
  slides: 'Each slide fills a page. Other scenes flow as text.',
  notes: 'Slides with notes below. Other scenes flow as text.',
  readable: 'Every recorded detail, as text.',
  paper: 'Every choice tells you which page to turn to.',
};

const icon = (d: string) =>
  `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;

/** Only accepts static DOM from the authorized export projection. The sandbox cannot run scripts,
 * navigate the top window, or load assets. Preview and print use the same page builder and styles. */
export function openPdfPreview(options: PdfPreviewOptions): PrintJob {
  active?.end();
  const run = options.run;
  const layouts: Layout[] = run
    ? ['audit', 'slides', 'notes', 'readable']
    : ['slides', 'notes', 'readable', ...(options.paperScenes ? ['paper' as const] : [])];
  const trigger = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'pdf-preview';
  dialog.setAttribute('aria-labelledby', 'pdf-preview-heading');
  const radios = layouts
    .map(
      (value) =>
        `<label class="pdf-radio" data-layout-option="${value}"><input type="radio" name="pdf-layout" value="${value}" aria-label="${LAYOUT_NAMES[value]}" aria-describedby="pdf-layout-${value}"><span><b>${LAYOUT_NAMES[value]}</b><small id="pdf-layout-${value}"><span>${!run && value === 'readable' ? 'Every authored scene, with readable text.' : DESCRIPTIONS[value]}</span> <span data-estimate="${value}"></span></small></span></label>`
    )
    .join('');
  const builds = BUILD_MODES.map((m) => `<option value="${m.value}">${m.label}</option>`).join('');
  dialog.innerHTML = `<header class="pdf-head"><div><h2 id="pdf-preview-heading">Print preview</h2><p class="pdf-sub" data-context></p></div><span class="pdf-scope" data-scope></span><button type="button" aria-label="Close preview" data-close title="Close preview">${icon('m6 6 12 12M18 6 6 18')}</button></header>
    <div class="pdf-scrim" data-scrim hidden></div>
    <section class="pdf-rail" id="pdf-options" aria-labelledby="pdf-options-heading" data-rail>
      <div class="pdf-rail-head"><span class="pdf-grab" aria-hidden="true"></span><h3 id="pdf-options-heading" tabindex="-1">PDF options</h3><button type="button" class="pdf-done" data-done>Done</button></div>
      <fieldset class="pdf-group"><legend>Layout</legend>${radios}</fieldset>
      <fieldset class="pdf-group" data-include-group><legend>Include</legend>
        <label class="pdf-check" data-summary-wrap><input type="checkbox" data-summary checked><span>Run summary page</span></label>
        <label class="pdf-check" data-unvisited-wrap><input type="checkbox" data-unvisited><span>Scenes not visited<small>Facilitator copies only.</small></span></label>
        <label class="pdf-check" data-map-wrap><input type="checkbox" data-map><span>Narrative map<small>Every scene title, with this run's route.</small></span></label>
        <label class="pdf-check" data-include-wrap><input type="checkbox" data-include><span>Presenter notes<small data-note-status></small></span></label>
        <label class="pdf-field" data-build-wrap>Slides with build steps<select aria-label="Slides with build steps" data-build>${builds}</select></label>
      </fieldset>
      ${pageSetupControls}
      <p class="pdf-local">Made on this device. Nothing is uploaded.</p>
    </section>
    <nav class="pdf-nav" aria-label="Preview navigation"><p class="pdf-where" aria-live="polite"><output></output><span class="pdf-where-detail" data-where-detail></span></p><div class="pdf-step" role="group" aria-label="Step by" data-step-group><button type="button" data-step="scene" aria-pressed="false">Scene</button><button type="button" data-step="page" aria-pressed="true">Page</button></div><div class="pdf-turn"><button type="button" data-prev aria-label="Previous page">${icon('m15 6-6 6 6 6')}</button><button type="button" class="pdf-page-of" data-page-of aria-haspopup="dialog" title="Show all pages"></button><button type="button" data-next aria-label="Next page">${icon('m9 6 6 6-6 6')}</button></div></nav>
    <div class="pdf-preview-stage" data-stage><div class="pdf-preview-slot"></div></div>
    <div class="pdf-summary"><p data-summary-line></p><button data-zoom type="button" class="pdf-zoom" aria-pressed="false">Zoom in</button><button type="button" class="pdf-change" data-change aria-expanded="false" aria-controls="pdf-options">Change</button></div>
    <div class="pdf-actions"><p class="pdf-preview-status" role="status"></p><button type="button" class="pdf-preview-save" data-print>Print / Save PDF</button></div>`;
  const get = <T extends HTMLElement>(s: string) => dialog.querySelector<T>(s)!;
  const size = get<HTMLSelectElement>('[data-size]');
  const shape = get<HTMLSelectElement>('[data-shape]');
  const orientation = get<HTMLSelectElement>('[data-orientation]');
  const build = get<HTMLSelectElement>('[data-build]');
  const summaryBox = get<HTMLInputElement>('[data-summary]');
  const unvisitedBox = get<HTMLInputElement>('[data-unvisited]');
  const mapBox = get<HTMLInputElement>('[data-map]');
  const include = get<HTMLInputElement>('[data-include]');
  const stage = get('[data-stage]');
  const slot = get('.pdf-preview-slot');
  const frame = document.createElement('iframe');
  frame.title = 'Exported page';
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.tabIndex = -1;
  slot.append(frame);
  let layout: Layout =
    options.initialLayout && layouts.includes(options.initialLayout)
      ? options.initialLayout
      : layouts[0];
  let noteEpoch = 0;
  let privateNotes: readonly string[] | null = null;
  let zoom = false;
  let pos = 0;
  let done = false;
  let printJob: PrintJob | undefined;
  let observer: ResizeObserver | undefined;
  let fontsSettled = false;
  let units: readonly NavUnit[] = [];
  /** Kept for as long as the dialog is open, across layouts. */
  let step: StepUnit = 'page';
  /** Set when the unit changes, so the new stop shows the page already on screen. */
  let keepPage: number | null = null;
  let stepBoth = false;
  let pageCount = 0;
  let estimateTimer: ReturnType<typeof setTimeout> | undefined;
  const cache = new Map<string, PagedResult>();
  const readableCounts = new Map<string, number>();
  const notesForRun = run?.model.audience === 'full-facilitator';
  const notesAvailable = run
    ? notesForRun
    : !!(options.handoutNotes || options.requestHandoutNotes);
  if (run) {
    mapBox.checked = run.mapAvailable && run.mapInitially;
    // Full facilitator copies list the scenes not visited unless the facilitator turns it off.
    unvisitedBox.checked = run.unvisitedAvailable;
  }
  // A storage write from another tab ends the preview only when it revokes this report.
  const onStorage = () => void current();
  const end = () => {
    if (done) return;
    done = true;
    privateNotes = null;
    noteEpoch++;
    clearTimeout(estimateTimer);
    printJob?.end();
    observer?.disconnect();
    grid.destroy();
    cache.clear();
    window.removeEventListener('pagehide', end);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('resize', fit);
    window.removeEventListener('resize', resizeSheet);
    if (dialog.open) dialog.close();
    dialog.remove();
    if (active === job) active = undefined;
    const preferred = options.returnFocus?.();
    const back = preferred?.isConnected ? preferred : trigger;
    if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    options.onEnd?.();
  };
  const job = { end, ended: () => done };
  function current() {
    if (done) return false;
    if (options.isCurrent && !options.isCurrent()) {
      end();
      return false;
    }
    return true;
  }
  const paged = (l: Layout = layout) => l !== 'readable' || (!run && !!options.paperScenes);
  const dimsFor = (l: Layout): [number, number] => {
    if (l === 'slides') return [...SLIDE[shape.value as keyof typeof SLIDE]] as [number, number];
    const d = PAPER[size.value as keyof typeof PAPER] ?? PAPER.a4;
    return orientation.value === 'landscape' ? [d[1], d[0]] : [d[0], d[1]];
  };
  const showNotes = () =>
    include.checked &&
    (run ? notesForRun : privateNotes !== null) &&
    (layout === 'audit' || layout === 'notes');
  const readableSections = () =>
    options.readable.filter((section) => {
      const extra = section.dataset.pdfExtra;
      if (extra === 'map') return mapBox.checked;
      if (extra === 'appendix') return unvisitedBox.checked;
      return true;
    });
  const scopeText = () =>
    showNotes() && options.requestHandoutNotes
      ? 'Authored scenario, private presenter notes'
      : options.scope;

  function settingsFor(l: PagedLayout, doc: Document): PageSettings {
    const [w, h] = dimsFor(l);
    doc.documentElement.style.setProperty('--w', `${w}px`);
    doc.documentElement.style.setProperty('--h', `${h}px`);
    const look = applyAppearance(dialog, doc.body);
    const extras =
      run && l === 'audit'
        ? options.readable.filter((section) => {
            const extra = section.dataset.pdfExtra;
            if (extra === 'map') return mapBox.checked;
            // With the summary on, a titles-only appendix would repeat its list of titles.
            if (extra === 'appendix')
              return unvisitedBox.checked && !(summaryBox.checked && run.unvisitedTitlesOnly);
            return false;
          })
        : [];
    return {
      w,
      h,
      margin: look.margin,
      ratio: shape.value === 'classic' ? 4 / 3 : 16 / 9,
      build: build.value as BuildMode,
      summary: summaryBox.checked,
      notes:
        (l === 'audit' || l === 'notes') &&
        include.checked &&
        (run ? notesForRun : privateNotes !== null),
      unvisited: unvisitedBox.checked,
      title: options.title,
      scope: scopeText(),
      footLeft: run?.footLeft ?? '',
      header: look.header,
      footer: look.footer,
      extras,
    };
  }
  function pagedFor(l: PagedLayout, doc: Document): PagedResult {
    const s = settingsFor(l, doc);
    const key = JSON.stringify([
      l,
      { ...s, extras: s.extras.length },
      s.extras.map((x) => x.dataset.pdfExtra),
      doc.body.className,
      fontsSettled,
    ]);
    const hit = cache.get(key);
    if (hit) return hit;
    const source: SlideSource = run
      ? { model: run.model, build: s.build }
      : { items: authoredItems(options.presentation ?? []), notes: privateNotes };
    const result =
      l === 'paper' && !run && options.paperScenes
        ? paperPlayPages(doc, options.paperScenes, s)
        : l === 'audit' && run
          ? slideAuditPages(doc, run.model, s)
          : l === 'notes' || l === 'readable'
            ? notesPages(doc, source, s, l === 'readable')
            : slidePages(doc, source, s);
    if (doc.body.classList.contains('monochrome'))
      for (const sheet of result.sheets) grayscaleFigures(sheet);
    cache.set(key, result);
    return result;
  }
  function readableSheet(
    doc: Document,
    source: HTMLElement,
    index: number,
    total: number,
    look: { header: string; footer: string }
  ) {
    const sheet = doc.createElement('article');
    sheet.className = 'sheet';
    const label = doc.createElement('header');
    label.textContent = [look.header, scopeText(), `${index + 1} / ${total}`]
      .filter(Boolean)
      .join(' | ');
    const content = doc.createElement('main');
    content.append(doc.importNode(source, true));
    const footer = doc.createElement('footer');
    footer.textContent = look.footer;
    sheet.append(label, content, footer);
    return sheet;
  }
  /** Readable sections flow across printed pages; estimate their count by measuring. */
  function readableEstimate(doc: Document): number {
    const [w, h] = dimsFor('readable');
    const look = applyAppearance(dialog, doc.body);
    const key = JSON.stringify([w, h, look, mapBox.checked, unvisitedBox.checked, fontsSettled]);
    const hit = readableCounts.get(key);
    if (hit !== undefined) return hit;
    const area = doc.createElement('div');
    area.className = 'measure readable-measure';
    area.style.width = `${w}px`;
    doc.body.append(area);
    const sections = readableSections();
    let count = 0;
    for (const [i, section] of sections.entries()) {
      const sheet = readableSheet(doc, section, i, sections.length, look);
      sheet.style.minHeight = '0';
      area.append(sheet);
      count += Math.max(1, Math.ceil((sheet.offsetHeight - 2) / h));
      sheet.remove();
    }
    area.remove();
    readableCounts.set(key, count);
    return count;
  }

  function fit() {
    if (done) return;
    const [w, h] = dimsFor(layout);
    const styles = getComputedStyle(stage);
    const availW =
      stage.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight);
    const availH =
      stage.clientHeight - parseFloat(styles.paddingTop) - parseFloat(styles.paddingBottom);
    if (availW <= 0 || availH <= 0) return;
    // The whole page always fits; Zoom shows it at actual size.
    const scale = zoom ? 1 : Math.min(availW / w, availH / h);
    // Measure the pages themselves: the body is at least as tall as the previous frame.
    const last = frame.contentDocument?.body.lastElementChild as HTMLElement | null | undefined;
    const natural = Math.max(h, last ? last.offsetTop + last.offsetHeight : 0);
    frame.style.width = `${w}px`;
    frame.style.height = `${natural}px`;
    frame.style.transform = `scale(${scale})`;
    slot.style.width = `${w * scale}px`;
    slot.style.height = `${natural * scale}px`;
    slot.style.marginTop = natural * scale < availH ? `${(availH - natural * scale) / 2}px` : '0';
  }

  function updateChrome() {
    for (const value of layouts) {
      const radio = dialog.querySelector<HTMLInputElement>(
        `input[name="pdf-layout"][value="${value}"]`
      )!;
      radio.checked = value === layout;
    }
    const isRun = !!run;
    get('[data-summary-wrap]').hidden = !(isRun && layout === 'audit');
    get('[data-unvisited-wrap]').hidden = !(
      isRun &&
      run!.unvisitedAvailable &&
      (layout === 'audit' || layout === 'readable')
    );
    get('[data-map-wrap]').hidden = !(
      isRun &&
      run!.mapAvailable &&
      (layout === 'audit' || layout === 'readable')
    );
    get('[data-include-wrap]').hidden = !(
      notesAvailable &&
      (layout === 'notes' || (isRun && layout === 'audit'))
    );
    get('[data-build-wrap]').hidden = !(isRun && paged());
    const unvisitedNote = get('[data-unvisited-wrap] small');
    unvisitedNote.textContent =
      layout === 'audit' && summaryBox.checked && run?.unvisitedTitlesOnly
        ? 'Titles in the run summary. Facilitator copies only.'
        : run?.unvisitedTitlesOnly
          ? 'Titles at the end. Facilitator copies only.'
          : 'Titles and scene content at the end. Facilitator copies only.';
    const group = get('[data-include-group]');
    group.hidden = Array.from(group.querySelectorAll<HTMLElement>(':scope > label')).every(
      (x) => x.hidden
    );
    for (const x of dialog.querySelectorAll<HTMLElement>('[data-paper-only]'))
      x.hidden = layout === 'slides';
    for (const x of dialog.querySelectorAll<HTMLElement>('[data-shape-only]'))
      x.hidden = layout === 'readable';
    get('[data-note-status]').textContent = include.checked
      ? layout === 'notes'
        ? 'Print below each slide.'
        : 'Print under each scene.'
      : layout === 'notes'
        ? 'Off: space for handwritten notes.'
        : '';
    const paperName = PAPER_NAMES[size.value] ?? 'A4';
    const sizeName =
      layout === 'slides'
        ? shape.value === 'classic'
          ? '4:3'
          : '16:9'
        : `${paperName}${orientation.value === 'landscape' ? ' landscape' : ''}`;
    get('[data-setup-summary]').textContent =
      layout === 'slides'
        ? `${sizeName} slides, ${get<HTMLSelectElement>('[data-margin]').value} margins`
        : `${paperName}, ${orientation.value}, ${get<HTMLSelectElement>('[data-margin]').value} margins`;
    const count = pageCount
      ? `${paged() ? '' : 'about '}${pageCount} ${pageCount === 1 ? 'page' : 'pages'}`
      : '';
    const line = get('[data-summary-line]');
    line.replaceChildren();
    const b = document.createElement('b');
    b.textContent = LAYOUT_NAMES[layout];
    line.append(b, `, ${sizeName}${count ? `, ${count}` : ''}`);
    get('[data-context]').textContent = options.subtitle ?? options.title;
    get('[data-scope]').textContent = scopeText();
  }

  function setEstimate(l: Layout, count: number) {
    const target = dialog.querySelector(`[data-estimate="${l}"]`);
    if (target)
      target.textContent = count ? `About ${count} ${count === 1 ? 'page' : 'pages'}.` : '';
  }
  /** Page estimates for the other layouts, after the current one is on screen. */
  function scheduleEstimates() {
    clearTimeout(estimateTimer);
    estimateTimer = setTimeout(() => {
      if (done || printJob) return;
      const doc = frame.contentDocument!;
      const saved = [doc.body.className, doc.documentElement.style.cssText];
      try {
        for (const l of layouts) {
          if (l === layout) continue;
          doc.body.className = `${l}${paged(l) ? ' paged' : ''}`;
          if (paged(l)) setEstimate(l, pagedFor(l, doc).sheets.length);
          else {
            doc.documentElement.style.setProperty('--w', `${dimsFor(l)[0]}px`);
            doc.documentElement.style.setProperty('--h', `${dimsFor(l)[1]}px`);
            setEstimate(l, readableEstimate(doc));
          }
        }
      } finally {
        doc.body.className = saved[0];
        doc.documentElement.style.cssText = saved[1];
        applyAppearance(dialog, doc.body);
      }
    }, 60);
  }

  function render(all = false) {
    const doc = frame.contentDocument!;
    const [w, h] = dimsFor(layout);
    doc.body.className = `${layout}${paged() ? ' paged' : ''}`;
    doc.documentElement.style.setProperty('--w', `${w}px`);
    doc.documentElement.style.setProperty('--h', `${h}px`);
    const look = applyAppearance(dialog, doc.body);
    doc.querySelector('style[data-paper-size]')!.textContent =
      `@page {size:${w}px ${h}px; margin:0}`;
    let sheets: HTMLElement[];
    if (paged()) {
      doc.body.replaceChildren();
      const result = pagedFor(layout, doc);
      pageCount = result.sheets.length;
      // Scenes and printed pages do not line up one to one: a scene can run across pages, and a
      // page can hold several scenes. The arrows step by whichever the reader chose.
      const pages = pageStops(pageCount, result.scenes);
      const scenes = result.scenes.length ? result.scenes : pages;
      stepBoth = !sameStops(scenes, pages);
      units = stepBoth && step === 'scene' ? scenes : pages;
      setEstimate(layout, pageCount);
      if (keepPage !== null) pos = stopForPage(units, keepPage);
      pos = Math.min(pos, Math.max(0, units.length - 1));
      const unit = units[pos];
      sheets = all || !unit ? [...result.sheets] : result.sheets.slice(unit.first, unit.last + 1);
      doc.body.replaceChildren(...sheets);
    } else {
      const sources = readableSections();
      // The counter says which section; the name says what it is.
      units = sources.map((source, i) => ({
        label:
          source.querySelector('h1, h2, h3, h4')?.textContent?.replace(/\s+/g, ' ').trim() ||
          `Section ${i + 1}`,
        detail: '',
        first: i,
        last: i,
      }));
      stepBoth = false;
      pos = Math.min(pos, Math.max(0, units.length - 1));
      const chosen = all
        ? sources.map((s, i) => [s, i] as const)
        : sources.length
          ? [[sources[pos], pos] as const]
          : [];
      sheets = chosen.map(([source, i]) => readableSheet(doc, source, i, sources.length, look));
      doc.body.replaceChildren(...sheets);
      if (doc.body.classList.contains('monochrome'))
        for (const sheet of sheets) grayscaleFigures(sheet);
      pageCount = readableEstimate(doc);
      setEstimate(layout, pageCount);
    }
    keepPage = null;
    const unit = units[pos];
    // The position ("Scene 1 of 8") changes as you move; the written title is what to read.
    get('output').textContent = unit ? unit.label : 'No pages';
    get('[data-where-detail]').textContent = unit?.detail ? unit.detail : '';
    const whereLine = get('.pdf-where');
    whereLine.toggleAttribute('data-solo', !unit?.detail);
    whereLine.title = unit ? [unit.detail, unit.label].filter(Boolean).join(', ') : '';
    const counter = get<HTMLButtonElement>('[data-page-of]');
    const count = !unit
      ? ''
      : paged()
        ? pageCounter(unit, pageCount)
        : `Section ${pos + 1} of ${units.length}`;
    // Phones drop the leading word ("2 of 9") so the scene name keeps its room.
    const [word, rest] = count.split(/ (.*)/);
    const lead = document.createElement('span');
    lead.className = 'pdf-count-word';
    lead.textContent = `${word} `;
    counter.replaceChildren(...(count ? [lead, rest ?? ''] : []));
    counter.hidden = !unit;
    counter.setAttribute('aria-label', `${count}. Show all ${paged() ? 'pages' : 'sections'}`);
    const noun = !paged() ? 'section' : stepBoth && step === 'scene' ? 'scene' : 'page';
    get('[data-step-group]').hidden = !stepBoth;
    for (const b of dialog.querySelectorAll<HTMLButtonElement>('[data-step]'))
      b.setAttribute('aria-pressed', String(b.dataset.step === step));
    get('[data-prev]').setAttribute('aria-label', `Previous ${noun}`);
    get('[data-next]').setAttribute('aria-label', `Next ${noun}`);
    get<HTMLButtonElement>('[data-prev]').disabled = pos === 0;
    get<HTMLButtonElement>('[data-next]').disabled = pos + 1 >= units.length;
    get<HTMLButtonElement>('[data-print]').disabled = !units.length || !fontsSettled;
    frame.style.background = paged() ? 'transparent' : 'white';
    get('.pdf-preview-status').textContent = !units.length
      ? 'No pages are available for this layout.'
      : !fontsSettled
        ? 'Preparing print fonts.'
        : !paged() && (sheets[0]?.offsetHeight ?? 0) > h + 2
          ? 'This section continues across printed pages.'
          : '';
    updateChrome();
    if (!all) {
      fit();
      stage.scrollTop = 0;
      scheduleEstimates();
    }
  }

  function setLayout(next: Layout) {
    layout = next;
    // Private authored notes are confirmed for one layout only; a run's notes follow its consent.
    if (options.requestHandoutNotes) {
      noteEpoch++;
      privateNotes = null;
      include.checked = false;
      include.disabled = false;
    }
    pos = 0;
    render();
  }

  const grid = createPageGrid({
    host: dialog,
    source: () => frame.contentDocument!,
    returnFocus: () => get('[data-page-of]'),
    onPick: (index) => {
      if (!current()) return;
      if (paged()) {
        // Show the picked page itself; by scene, the scene that starts on (or holds) it,
        // scrolled to the picked page.
        keepPage = index;
        render();
        const sheet = pagedFor(layout as PagedLayout, frame.contentDocument!).sheets[index];
        const scale = Number(/scale\(([\d.]+)\)/.exec(frame.style.transform)?.[1]) || 1;
        if (sheet?.isConnected) stage.scrollTop = sheet.offsetTop * scale;
      } else {
        pos = index;
        render();
      }
      get('[data-page-of]').focus();
    },
  });

  /** Every page of the current layout, exactly as the preview renders it, and nothing more. */
  function openGrid() {
    const doc = frame.contentDocument!;
    const [w, h] = dimsFor(layout);
    let entries: GridEntry[];
    let at: number;
    if (paged()) {
      const result = pagedFor(layout as PagedLayout, doc);
      entries = result.sheets.map((sheet, i) => ({
        index: i,
        name: `Page ${i + 1}`,
        scenes: pageCaption(i, result.scenes),
        sheet,
        w,
        h,
      }));
      at = units[pos]?.first ?? 0;
    } else {
      const look = applyAppearance(dialog, doc.body);
      const sources = readableSections();
      const mono = doc.body.classList.contains('monochrome');
      entries = sources.map((source, i) => {
        const sheet = readableSheet(doc, source, i, sources.length, look);
        if (mono) grayscaleFigures(sheet);
        return { index: i, name: `Section ${i + 1}`, scenes: '', sheet, w, h };
      });
      at = pos;
    }
    grid.open(entries, at, paged() ? 'page' : 'section');
  }

  const sheetBackground: HTMLElement[] = [];
  const narrow = () => window.matchMedia?.('(max-width: 859px)').matches ?? false;
  const sheetOpen = (open: boolean, restoreFocus = true) => {
    const rail = get('[data-rail]');
    const scrim = get('[data-scrim]');
    dialog.toggleAttribute('data-sheet-open', open);
    scrim.hidden = !open;
    get('[data-change]').setAttribute('aria-expanded', String(open));
    for (const element of sheetBackground.splice(0)) element.inert = false;
    if (open && narrow()) {
      for (const element of dialog.children) {
        if (
          element instanceof HTMLElement &&
          element !== rail &&
          element !== scrim &&
          !element.inert
        ) {
          sheetBackground.push(element);
          element.inert = true;
        }
      }
      get('#pdf-options-heading').focus();
    } else if (!open && restoreFocus && narrow()) get('[data-change]').focus();
  };
  // Do not leave desktop navigation inert after rotating or widening the viewport.
  const resizeSheet = () => {
    if (dialog.hasAttribute('data-sheet-open') && !narrow()) sheetOpen(false, false);
  };

  try {
    document.body.append(dialog);
    dialog.showModal();
    const doc = frame.contentDocument!;
    // Set policy before importing any authorized page nodes. No scenario string becomes shell markup.
    const meta = doc.createElement('meta');
    meta.httpEquiv = 'Content-Security-Policy';
    meta.content =
      "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
    doc.head.append(meta);
    const style = doc.createElement('style');
    // The player's own deck themes, each scoped to its stages, then the paper styles.
    style.textContent = [visualStyles, allStageCss(), paperStyles, mapStyles].join('\n');
    const paper = doc.createElement('style');
    paper.dataset.paperSize = '';
    doc.head.append(style, paper);
    // Presenter participant windows play slides in the system type stack (pdfPreviewPaper.css).
    if (options.run?.model.summary.presented) doc.documentElement.dataset.runKind = 'presented';
    doc.title = options.fileStem;
    size.replaceChildren(...Object.entries(PAPER_NAMES).map(([v, t]) => new Option(t, v)));
    size.value = 'a4';
    for (const radio of dialog.querySelectorAll<HTMLInputElement>('input[name="pdf-layout"]'))
      radio.onchange = () => {
        if (radio.checked && current()) setLayout(radio.value as Layout);
      };
    get('[data-rail]').addEventListener('change', (event) => {
      const target = event.target as HTMLElement;
      if (target.matches('input[name="pdf-layout"], [data-include]')) return;
      if (current()) render();
    });
    let typing: ReturnType<typeof setTimeout> | undefined;
    for (const input of dialog.querySelectorAll<HTMLInputElement>('[data-header], [data-footer]'))
      input.addEventListener('input', () => {
        clearTimeout(typing);
        typing = setTimeout(() => current() && render(), 250);
      });
    include.onchange = async () => {
      const ticket = ++noteEpoch;
      if (!current()) return;
      if (run || options.handoutNotes) {
        privateNotes = include.checked ? (options.handoutNotes ?? null) : null;
        render();
        return;
      }
      privateNotes = null;
      if (!include.checked) {
        render();
        return;
      }
      include.disabled = true;
      try {
        const notes = await options.requestHandoutNotes?.();
        if (ticket !== noteEpoch || !current()) return;
        privateNotes = notes ?? null;
      } catch {
        privateNotes = null;
      } finally {
        if (ticket === noteEpoch && !done) {
          include.disabled = false;
          include.checked = privateNotes !== null;
          render();
        }
      }
    };
    const turn = (by: number) => {
      if (!current() || printJob) return;
      const next = pos + by;
      if (next < 0 || next >= units.length) return;
      pos = next;
      render();
    };
    get('[data-prev]').onclick = () => turn(-1);
    get('[data-next]').onclick = () => turn(1);
    for (const b of dialog.querySelectorAll<HTMLButtonElement>('[data-step]'))
      b.onclick = () => {
        const next = b.dataset.step as StepUnit;
        if (!current() || next === step) return;
        keepPage = units[pos]?.first ?? 0;
        step = next;
        render();
      };
    // Arrow keys turn pages too, except where they already move within a control.
    dialog.addEventListener('keydown', (event) => {
      if (grid.isOpen() || event.altKey || event.ctrlKey || event.metaKey) return;
      if (narrow() && dialog.hasAttribute('data-sheet-open')) {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          sheetOpen(false);
        } else if (event.key === 'Tab') {
          const rail = get('[data-rail]');
          const controls = [
            ...rail.querySelectorAll<HTMLElement>(
              'button, input, select, textarea, summary, [href], [tabindex]'
            ),
          ].filter((element) => {
            if (
              element.tabIndex < 0 ||
              element.matches(':disabled') ||
              element.closest('[hidden], [inert]')
            )
              return false;
            const closed = element.closest('details:not([open])');
            if (closed && element !== closed.querySelector('summary')) return false;
            return getComputedStyle(element).display !== 'none';
          });
          const first = controls[0];
          const last = controls[controls.length - 1];
          const focused = document.activeElement;
          if (
            event.shiftKey
              ? focused === first || !controls.includes(focused as HTMLElement)
              : focused === last
          ) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          }
        }
        return;
      }
      const by =
        event.key === 'ArrowRight' || event.key === 'PageDown'
          ? 1
          : event.key === 'ArrowLeft' || event.key === 'PageUp'
            ? -1
            : 0;
      if (!by) return;
      const target = event.target as HTMLElement;
      if (target.closest('input, select, textarea, [data-rail], [contenteditable]')) return;
      event.preventDefault();
      turn(by);
    });
    get('[data-page-of]').onclick = () => {
      if (!current() || !units.length) return;
      openGrid();
    };
    get('[data-zoom]').onclick = () => {
      if (!current()) return;
      zoom = !zoom;
      get('[data-zoom]').setAttribute('aria-pressed', String(zoom));
      get('[data-zoom]').textContent = zoom ? 'Fit page' : 'Zoom in';
      dialog.toggleAttribute('data-zoomed', zoom);
      fit();
      if (!zoom) stage.scrollLeft = 0;
    };
    get('[data-change]').onclick = () => sheetOpen(!dialog.hasAttribute('data-sheet-open'));
    get('[data-done]').onclick = () => sheetOpen(false);
    get('[data-scrim]').onclick = () => sheetOpen(false);
    get('[data-close]').onclick = end;
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      if (grid.isOpen()) grid.close();
      else if (dialog.hasAttribute('data-sheet-open')) sheetOpen(false);
      else end();
    });
    dialog.addEventListener('close', end);
    window.addEventListener('pagehide', end);
    window.addEventListener('storage', onStorage);
    window.addEventListener('resize', fit);
    window.addEventListener('resize', resizeSheet);
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(fit);
      observer.observe(stage);
    }
    // After the print sheet closes (printed or cancelled), revoke printing and keep the preview
    // open with its choices, so another layout or paper size can be saved without starting over.
    const afterPrint = () => {
      dialog.removeEventListener('pointerdown', afterPrint, true);
      dialog.removeEventListener('keydown', afterPrint, true);
      const job = printJob;
      printJob = undefined;
      job?.end();
      if (done) return;
      doc.body.classList.remove('authorized-print');
      doc.title = options.fileStem;
      render();
    };
    get('[data-print]').onclick = () => {
      if (!current() || printJob || !units.length || !fontsSettled) return;
      try {
        render(true);
        const win = frame.contentWindow!;
        doc.body.classList.add('authorized-print');
        // Page-menu printing cannot print the preview. Only this sheet can print this snapshot.
        const privateCopy = showNotes() && !!privateNotes && !!options.requestHandoutNotes;
        const stem = privateCopy ? `${options.fileStem}-private-notes` : options.fileStem;
        doc.title = stem;
        // Desktop browsers can end the job inside print(), before `next` is assigned.
        let next: PrintJob | undefined;
        next = printWithTitle(stem, { document, window: win }, () => {
          if (!next || printJob === next) afterPrint();
        });
        siteHooks?.exportCompleted('pdf');
        if (!next.ended()) {
          printJob = next;
          // On mobile afterprint can arrive late or never; the first return to our controls revokes it.
          dialog.addEventListener('pointerdown', afterPrint, { once: true, capture: true });
          dialog.addEventListener('keydown', afterPrint, { once: true, capture: true });
        }
      } catch {
        afterPrint();
      }
    };
    active = job;
    void addPrintFonts(frame.contentWindow!).finally(() => {
      fontsSettled = true;
      cache.clear();
      readableCounts.clear();
      if (!done && !printJob) render();
    });
    render();
    dialog.querySelector<HTMLInputElement>('input[name="pdf-layout"]:checked')?.focus();
    return job;
  } catch (error) {
    end();
    throw error;
  }
}
