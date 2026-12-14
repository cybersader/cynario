import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RunExportStep, RunExportV1, RunReport } from './runExport';
import { slideAuditModel } from './slideAudit';
import {
  matchesQuery,
  pageCaption,
  pageCounter,
  pageStops,
  sameStops,
  stopForPage,
} from './pdfNav';
import { openPdfPreview, type PdfPreviewOptions } from './pdfPreview';
import type { PrintJob } from './printWithTitle';

/** Synthetic data only. */
const at = (m: number) => new Date(Date.UTC(2026, 11, 5, 17, m)).toISOString();

describe('pdfNav', () => {
  // Scene 1 fills page 0; scenes 2 and 3 share page 1; scene 3 runs on to page 2.
  const scenes = [
    { label: 'Scene 1 of 3', detail: 'Alpha', first: 0, last: 0 },
    { label: 'Scene 2 of 3', detail: 'Bravo', first: 1, last: 1 },
    { label: 'Scene 3 of 3', detail: 'Charlie', first: 1, last: 2 },
  ];

  it('names each page for the scenes on it, once per page', () => {
    const pages = pageStops(3, scenes);
    expect(pages.map((p) => [p.label, p.detail, p.first])).toEqual([
      ['Scene 1 of 3', 'Alpha', 0],
      ['Scenes 2 to 3 of 3', 'Bravo, Charlie', 1],
      ['Scene 3 of 3', 'Charlie', 2],
    ]);
    expect(sameStops(pages, scenes)).toBe(false);
    expect(sameStops(pages, pageStops(3, pages))).toBe(true);
  });

  it('finds the stop showing a page in either unit', () => {
    expect(stopForPage(scenes, 1)).toBe(1);
    expect(stopForPage(scenes, 2)).toBe(2);
    expect(stopForPage(pageStops(3, scenes), 2)).toBe(2);
  });

  it('captions a page holding several scenes without listing every title', () => {
    expect(pageCaption(0, scenes)).toBe('Scene 1 of 3, Alpha');
    expect(pageCaption(1, scenes)).toBe('Scenes 2 to 3, Bravo and 1 more');
    expect(pageCaption(2, scenes)).toBe('Scene 3 of 3, Charlie');
    const mixed = [{ label: 'Run summary', detail: '', first: 0, last: 0 }, scenes[0]];
    expect(pageCaption(0, mixed)).toBe('Run summary and 1 more');
  });

  it('counts pages, and page ranges for a long scene', () => {
    expect(pageCounter(scenes[0], 3)).toBe('Page 1 of 3');
    expect(pageCounter(scenes[2], 3)).toBe('Pages 2 to 3 of 3');
  });

  it('matches every search word in any order, ignoring case', () => {
    expect(matchesQuery('Scene 2 Harbor  lockdown', 'lockdown harbor')).toBe(true);
    expect(matchesQuery('Scene 2 Harbor', 'harbour')).toBe(false);
    expect(matchesQuery('anything', '  ')).toBe(true);
  });
});

// ---- The preview dialog ----

const step = (
  number: number,
  id: string,
  title: string,
  extra: Partial<RunExportStep> = {}
): RunExportStep => ({
  number,
  scene: { id, title, mode: 'decision', visit: 1 },
  enteredAt: at(number * 5),
  durationSeconds: 300,
  ending: false,
  shown: { text: `${title} body`, basis: 'recorded-authored' },
  slides: [],
  options: [
    { id: 'a', label: 'Isolate now', enabled: true, chosen: true },
    { id: 'b', label: 'Wait and watch', enabled: true, chosen: false },
  ],
  choice: { id: 'a', label: 'Isolate now', onFinalRoute: true },
  answers: null,
  variablesChanged: null,
  facilitator: null,
  ...extra,
});

const slide = (n: number, buildStep: number | null, minute: number) => ({
  number: String(n),
  slide: n,
  stacked: null,
  buildStep,
  of: 2,
  title: `Slide ${n} title`,
  text: `Slide ${n} text`,
  basis: 'recorded-authored' as const,
  shownAt: at(minute),
});

/** Two scenes: a decision on one page, then a two-slide scene. */
function report(): RunReport {
  const data = {
    format: 'cynario-run-export/1',
    exportedAt: at(59),
    audience: 'observer-safe',
    scenario: { id: 'syn', title: 'Synthetic drill', sceneCount: 5 },
    run: {
      id: 'r-0001',
      kind: 'presented',
      startedAt: at(0),
      endedAt: at(40),
      durationSeconds: 2400,
    },
    outcome: { reached: false, scenesVisited: 2 },
    steps: [
      step(1, 's1', 'Harbor alarm'),
      step(2, 's2', 'Lockdown briefing', {
        scene: { id: 's2', title: 'Lockdown briefing', mode: 'slides', visit: 1 },
        options: null,
        choice: null,
        slides: [slide(1, null, 10), slide(2, null, 12)],
      }),
    ],
    scenesNotPresented: null,
  } as unknown as RunExportV1;
  return {
    data,
    display: {
      stepShown: [null, null],
      stepNotes: [{ presenterNotes: null, perspectiveContext: null, aiGuidance: null }],
      supportDocuments: [],
      slideVisuals: [[], ['<p>first slide words</p>', '<p>quartermaster words</p>']],
      slideSteps: [[], [1, 1]],
    },
  };
}

let job: PrintJob | undefined;
let dialog: HTMLDialogElement;

beforeAll(() => {
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});

afterEach(() => {
  job?.end();
  job = undefined;
  vi.unstubAllGlobals();
});

function open(over: Partial<PdfPreviewOptions> = {}) {
  const section = document.createElement('section');
  section.innerHTML = '<h2>Route</h2><p>Report text</p>';
  job = openPdfPreview({
    title: 'Synthetic drill',
    fileStem: 'synthetic',
    scope: 'Observer-safe',
    run: {
      model: slideAuditModel(report()),
      footLeft: 'Run r-0001',
      mapAvailable: false,
      unvisitedAvailable: false,
      mapInitially: false,
      unvisitedTitlesOnly: true,
    },
    readable: [section],
    ...over,
  });
  dialog = document.querySelector('dialog.pdf-preview')!;
  return dialog;
}

const q = <T extends HTMLElement = HTMLElement>(s: string) => dialog.querySelector<T>(s)!;
const where = () => q('output').textContent;
const detail = () => q('[data-where-detail]').textContent;
const counter = () => q<HTMLButtonElement>('[data-page-of]');
const stepButton = (unit: 'scene' | 'page') => q<HTMLButtonElement>(`[data-step="${unit}"]`);
const layout = (name: string) => {
  const radio = q<HTMLInputElement>(`input[name="pdf-layout"][value="${name}"]`);
  radio.checked = true;
  radio.dispatchEvent(new Event('change'));
};
const press = (key: string, target: HTMLElement = dialog) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

describe('PDF preview: narrow options focus', () => {
  it.each(['Done', 'Escape', 'scrim'])('contains focus and restores Change on %s', (close) => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    open();
    const change = q('[data-change]');
    change.focus();
    change.click();
    expect(q('.pdf-head').inert).toBe(true);
    expect(q('.pdf-nav').inert).toBe(true);
    expect(q('[data-stage]').inert).toBe(true);
    expect(q('.pdf-actions').inert).toBe(true);
    const heading = q('#pdf-options-heading');
    expect(document.activeElement).toBe(heading);
    const backwards = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    heading.dispatchEvent(backwards);
    expect(backwards.defaultPrevented).toBe(true);
    expect(q('[data-rail]').contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(heading);
    // The last visible control wraps forward to Done, not to covered navigation.
    press('Tab', document.activeElement as HTMLElement);
    expect(document.activeElement).toBe(q('[data-done]'));
    if (close === 'Escape') press('Escape', q('[data-done]'));
    else q(close === 'Done' ? '[data-done]' : '[data-scrim]').click();
    expect(dialog.open).toBe(true);
    expect(dialog.hasAttribute('data-sheet-open')).toBe(false);
    expect(q('.pdf-nav').inert).toBe(false);
    expect(document.activeElement).toBe(change);
  });

  it('releases background controls when the viewport widens', () => {
    let narrow = true;
    vi.stubGlobal('matchMedia', () => ({ matches: narrow }));
    open();
    q('[data-change]').click();
    expect(q('.pdf-nav').inert).toBe(true);
    narrow = false;
    window.dispatchEvent(new Event('resize'));
    expect(q('.pdf-nav').inert).toBe(false);
    expect(dialog.hasAttribute('data-sheet-open')).toBe(false);
  });
});

describe('PDF preview: authored paper play', () => {
  const scenes = [
    {
      id: 'start',
      title: 'Start',
      unreachable: false,
      pages: [],
      terminal: false,
      choices: [{ label: 'Continue', target: 'end', condition: null }],
    },
    { id: 'end', title: 'Finish', unreachable: false, pages: [], terminal: true, choices: [] },
  ];
  it('offers paper play only for authored sources and resolves destination pages', () => {
    open({ run: undefined, paperScenes: scenes, initialLayout: 'paper' });
    const doc = q<HTMLIFrameElement>('iframe').contentDocument!;
    expect(doc.querySelector('[data-paper-target="end"]')?.textContent).toContain('turn to page 2');
    expect(doc.querySelector('.page-no')?.textContent).toBe('Page 1 of 2');
    q('[data-next]').click();
    expect(doc.body.textContent).toContain('The end');
    expect(q('[data-include-wrap]').hidden).toBe(true);
  });
  it('never offers authored routes on an observer-safe run even if supplied accidentally', () => {
    open({ paperScenes: scenes });
    expect(dialog.querySelector('input[value="paper"]')).toBeNull();
  });
});

describe('PDF preview: step by scene or page', () => {
  it('steps the Slide audit by scene, even when scenes share a page', () => {
    open();
    // jsdom measures nothing, so both scenes land on the page after the summary.
    expect(q('[data-step-group]').hidden).toBe(false);
    // Pages by default; Scene is one click away.
    expect(stepButton('page').getAttribute('aria-pressed')).toBe('true');
    expect(q('[data-next]').getAttribute('aria-label')).toBe('Next page');
    stepButton('scene').click();
    expect(stepButton('scene').getAttribute('aria-pressed')).toBe('true');
    expect(q('[data-next]').getAttribute('aria-label')).toBe('Next scene');
    expect(where()).toBe('Run summary');
    expect(counter().textContent).toBe('Page 1 of 2');
    q('[data-next]').click();
    expect(where()).toBe('Scene 1 of 2');
    q('[data-next]').click();
    expect(where()).toBe('Scene 2 of 2');
    expect(counter().textContent).toBe('Page 2 of 2');
    expect(q<HTMLButtonElement>('[data-next]').disabled).toBe(true);
  });

  it('switches to pages, keeping the page on screen, and arrows follow', () => {
    open();
    stepButton('scene').click();
    q('[data-next]').click();
    q('[data-next]').click();
    stepButton('page').click();
    expect(stepButton('page').getAttribute('aria-pressed')).toBe('true');
    expect(stepButton('scene').getAttribute('aria-pressed')).toBe('false');
    expect(q('[data-prev]').getAttribute('aria-label')).toBe('Previous page');
    // Page 2 holds both scenes: the position names the range, the title lists both in full.
    expect(counter().textContent).toBe('Page 2 of 2');
    expect(where()).toBe('Scenes 1 to 2 of 2');
    expect(detail()).toBe('Harbor alarm, Lockdown briefing');
    expect(q('.pdf-where').hasAttribute('data-solo')).toBe(false);
    expect(q('.pdf-where').title).toBe('Harbor alarm, Lockdown briefing, Scenes 1 to 2 of 2');
    expect(q<HTMLButtonElement>('[data-next]').disabled).toBe(true);
    press('ArrowLeft');
    expect(counter().textContent).toBe('Page 1 of 2');
    expect(where()).toBe('Run summary');
    // No written title: the name itself is the title.
    expect(q('.pdf-where').hasAttribute('data-solo')).toBe(true);
    // The choice holds for the rest of the dialog, across layouts.
    layout('slides');
    expect(stepButton('page').getAttribute('aria-pressed')).toBe('true');
    expect(q('[data-next]').getAttribute('aria-label')).toBe('Next page');
  });

  it('steps one slide per page by scene across a scene that spans pages', () => {
    open({ initialLayout: 'slides' });
    expect(q('[data-step-group]').hidden).toBe(false);
    stepButton('scene').click();
    expect(where()).toBe('Scene 1 of 2');
    press('ArrowRight');
    expect(where()).toBe('Scene 2 of 2');
    expect(counter().textContent).toBe('Pages 2 to 3 of 3');
    // Both slides of the scene are on screen.
    const frame = q<HTMLIFrameElement>('.pdf-preview-slot iframe');
    expect(frame.contentDocument!.querySelectorAll('.sheet')).toHaveLength(2);
    stepButton('page').click();
    expect(counter().textContent).toBe('Page 2 of 3');
    press('ArrowRight');
    expect(counter().textContent).toBe('Page 3 of 3');
    expect(where()).toBe('Scene 2 of 2');
  });

  it('hides the switch when scenes and pages are the same stops', () => {
    const pages = ['One', 'Two'].map((t) => {
      const a = document.createElement('article');
      a.innerHTML = `<h2>${t}</h2><p>${t} body</p>`;
      return a;
    });
    open({ run: undefined, presentation: pages, readable: pages, scope: 'Authored scenario' });
    expect(q('[data-step-group]').hidden).toBe(true);
    expect(q('[data-next]').getAttribute('aria-label')).toBe('Next page');
    expect(counter().textContent).toBe('Page 1 of 2');
  });

  it('groups the arrows around the counter, after the scene name and switch', () => {
    open();
    const order = Array.from(
      q('.pdf-nav').querySelectorAll('.pdf-where, [data-step-group], button')
    ).map(
      (el) =>
        el.getAttribute('data-step') ??
        (el.matches('[data-step-group]')
          ? 'switch'
          : el.matches('.pdf-where')
            ? 'name'
            : el.hasAttribute('data-prev')
              ? 'prev'
              : el.hasAttribute('data-next')
                ? 'next'
                : 'counter')
    );
    expect(order).toEqual(['name', 'switch', 'scene', 'page', 'prev', 'counter', 'next']);
  });

  it('does not turn pages while typing in a field', () => {
    open();
    press('ArrowRight', q('[data-header]'));
    expect(where()).toBe('Run summary');
  });
});

describe('PDF preview: page grid', () => {
  const grid = () => q('.pdf-grid');
  const tiles = () =>
    Array.from(dialog.querySelectorAll<HTMLButtonElement>('.pdf-tile')).filter(
      (t) => !t.closest('li')!.hidden
    );
  const search = (text: string) => {
    const input = q<HTMLInputElement>('[data-grid-search]');
    input.value = text;
    input.dispatchEvent(new Event('input'));
  };

  it('opens from the counter with every page, focus in the search box', () => {
    open({ initialLayout: 'slides' });
    expect(counter().getAttribute('aria-haspopup')).toBe('dialog');
    counter().click();
    expect(grid().hidden).toBe(false);
    expect(document.activeElement).toBe(q('[data-grid-search]'));
    expect(tiles().map((t) => t.getAttribute('aria-label'))).toEqual([
      'Page 1, Scene 1 of 2, Harbor alarm',
      'Page 2, Scene 2 of 2, Lockdown briefing',
      'Page 3, Scene 2 of 2, Lockdown briefing',
    ]);
    expect(tiles()[0].getAttribute('aria-current')).toBe('page');
    // The rest of the preview waits.
    expect(q('[data-stage]').inert).toBe(true);
    // Each thumbnail is the sandboxed page itself, under the same policy.
    const thumb = tiles()[0].querySelector('iframe')!;
    expect(thumb.getAttribute('sandbox')).toBe('allow-same-origin');
    const doc = thumb.contentDocument!;
    expect(doc.querySelector('meta')!.getAttribute('content')).toContain("default-src 'none'");
    expect(doc.body.textContent).toContain('Harbor alarm');
  });

  it('filters by scene name and by text on the page', () => {
    open({ initialLayout: 'slides' });
    counter().click();
    search('lockdown');
    expect(tiles()).toHaveLength(2);
    search('quartermaster');
    expect(tiles().map((t) => t.dataset.gridPage)).toEqual(['2']);
    expect(q('[data-grid-count]').textContent).toBe('1 of 3 pages match');
    search('nothing like this');
    expect(tiles()).toHaveLength(0);
    expect(q('[data-grid-count]').textContent).toBe('No pages match "nothing like this".');
  });

  it('jumps to a picked page and closes', () => {
    open({ initialLayout: 'slides' });
    counter().click();
    search('quartermaster');
    tiles()[0].click();
    expect(grid().hidden).toBe(true);
    expect(counter().textContent).toBe('Page 3 of 3');
    expect(q('[data-stage]').inert).toBe(false);
    expect(document.activeElement).toBe(counter());
    expect(dialog.querySelectorAll('.pdf-tile')).toHaveLength(0);
  });

  it('by scene, a picked page shows the scene that holds it', () => {
    open({ initialLayout: 'slides' });
    stepButton('scene').click();
    counter().click();
    const input = q<HTMLInputElement>('[data-grid-search]');
    search('quartermaster');
    // Enter in the search box opens the first match.
    press('Enter', input);
    expect(where()).toBe('Scene 2 of 2');
    expect(counter().textContent).toBe('Pages 2 to 3 of 3');
  });

  it('Escape closes the grid and leaves the preview open', () => {
    open();
    counter().click();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    q('[data-grid-search]').dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(grid().hidden).toBe(true);
    expect(dialog.isConnected).toBe(true);
    expect(document.activeElement).toBe(counter());
    // A cancel (the browser's Escape) with the grid open also closes only the grid.
    counter().click();
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(grid().hidden).toBe(true);
    expect(dialog.isConnected).toBe(true);
  });

  it('shows Full report sections, and only what the layout renders', () => {
    open({ initialLayout: 'readable' });
    expect(q('[data-step-group]').hidden).toBe(true);
    expect(counter().textContent).toBe('Section 1 of 1');
    expect(where()).toBe('Route');
    counter().click();
    expect(q('#pdf-grid-heading').textContent).toBe('Sections');
    expect(tiles()).toHaveLength(1);
    job?.end();
    // Observer-safe slide audit: the grid holds no facilitator material.
    open();
    counter().click();
    const text = Array.from(dialog.querySelectorAll<HTMLIFrameElement>('.pdf-tile iframe'))
      .map((f) => f.contentDocument!.body.textContent)
      .join(' ');
    expect(text).toContain('Harbor alarm');
    expect(text).not.toMatch(/presenter notes|not visited from here/i);
  });
});
