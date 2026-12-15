import { describe, expect, it, vi } from 'vitest';
import { printSlideVisual } from './printSlideVisual';
import { PRINT_FONT_FACES, addPrintFonts, fontFacesFromCss } from './printFonts';
import { facilitatorSlideReference } from './facilitatorSlideReference';
import { renderAudienceSlideBody } from '@/lib/presentation/audience/surface';
import { reportSlideLabel } from '@/lib/presentation/presentationAuditReport';
import {
  INK_SCOPE,
  STAGE_THEMES,
  roomSelectors,
  scopeSelector,
  stageRoomCss,
  stageThemeCss,
} from './stageThemeCss';
import { slideAuditPages, slidePages, type PageSettings } from './pdfPages';
import type { SlideAuditModel } from './slideAudit';

// The shape of a real AI-made deck banner: one attribute (letter-spacing) outside the closed
// vocabulary made the strict validator refuse the whole slide.
const BANNER =
  '<svg width="100%" viewBox="0 0 1000 48" role="img" aria-label="BEFORE WE START: " xmlns="http://www.w3.org/2000/svg"><rect width="1000" height="48" rx="8" fill="currentColor" opacity="0.08"/><text x="24" y="31" font-size="20" letter-spacing="2" fill="currentColor">BEFORE WE START:</text></svg>\n\n## Ground rules\n\n- Speak up';

describe('printSlideVisual', () => {
  it('draws an inline SVG the strict validator refuses, as SVG, with its geometry', () => {
    expect(renderAudienceSlideBody(BANNER)).toBeNull();
    const html = printSlideVisual(BANNER)!;
    const t = document.createElement('template');
    t.innerHTML = html;
    const svg = t.content.querySelector('svg')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 1000 48');
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.querySelectorAll('rect, text')).toHaveLength(2);
    expect(svg.querySelector('text')!.hasAttribute('letter-spacing')).toBe(false);
    expect(t.content.querySelector('h2')!.textContent).toBe('Ground rules');
    // Never the source as text.
    expect(t.content.textContent).not.toMatch(/<svg|viewBox=/);
  });

  it('strips scripts, handlers, external references and unsupported SVG elements', () => {
    const hostile =
      '<svg viewBox="0 0 10 10" onload="alert(1)"><script>alert(1)</script><rect width="5" height="5" fill="url(https://example.test/x)" onclick="x()"/><image href="https://example.test/i.png"/><foreignObject><div>x</div></foreignObject><use href="#a"/><circle r="2" style="fill:red"/><svg><rect width="1" height="1"/></svg></svg><img src="https://example.test/t.png" onerror="x()"><a href="javascript:alert(1)">go</a>';
    const html = printSlideVisual(hostile)!;
    expect(html).toContain('<svg');
    expect(html).toContain('<circle');
    expect(html).not.toMatch(
      /script|onload|onclick|onerror|https?:|javascript|<image|<use|foreignObject|style=|<img|<a\b/i
    );
    expect(html.match(/<svg/g)).toHaveLength(1);
  });

  it('keeps the closed class vocabulary, drops author classes and styles, keeps text', () => {
    const html = printSlideVisual(
      '<div class="cols" style="display:flex"><p class="briefing-lead x">Lead</p><section><p>Inner</p></section></div>'
    )!;
    expect(html).toContain('<p class="briefing-lead">Lead</p>');
    expect(html).toContain('Inner');
    expect(html).not.toMatch(/cols|style=|class="x/);
  });

  it('never draws a build step the caller did not ask for, and drops speaker notes', () => {
    const source =
      '<p>Intro</p><div data-build="rise"><p>First</p><p>FUTURE-STEP</p></div>\n<!-- notes: PRIVATE-NOTE -->';
    expect(printSlideVisual(source, 0)).not.toContain('FUTURE-STEP');
    expect(printSlideVisual(source, 1)).not.toContain('FUTURE-STEP');
    expect(printSlideVisual(source, 2)).toContain('FUTURE-STEP');
    // The same projection the participant renderer uses.
    const plain = '<p>Intro</p><div data-build="rise"><p>First</p><p>FUTURE-STEP</p></div>';
    for (const n of [0, 1, 2])
      expect(printSlideVisual(plain, n)).toBe(renderAudienceSlideBody(plain, n));
    expect(printSlideVisual(source, 0)).not.toContain('PRIVATE-NOTE');
    expect(printSlideVisual(source, 9)).toBeNull();
  });

  it('prints an image as its description: the closed preview cannot load it', () => {
    const html = printSlideVisual('![Harbor map](data:image/png;base64,AAAA)')!;
    expect(html).toContain('<figcaption>Harbor map</figcaption>');
    expect(html).not.toContain('data:image');
  });

  it('refuses unresolved bindings rather than print template source', () => {
    expect(printSlideVisual('Hello {{ name }}')).toBeNull();
  });
});

describe('Full facilitator reference', () => {
  it('carries no provenance banner inside the slide', () => {
    const html = facilitatorSlideReference(BANNER)!;
    expect(html).toContain('<svg');
    expect(html).not.toMatch(/Authored reference|not a reconstruction|class="basis"/);
  });

  it('labels a slide from its text, never from its first line of source', () => {
    expect(reportSlideLabel(BANNER)).toBe('BEFORE WE START:');
    expect(
      reportSlideLabel('<svg viewBox="0 0 4 4" class="x"><rect width="1" height="1"/></svg>')
    ).toBeNull();
  });
});

describe('stage theme CSS', () => {
  it('scopes the player theme to its stage, including the document and viewport rules', () => {
    const scope = '.stage[data-stage-theme="night"]';
    expect(scopeSelector(':root', scope)).toBe(scope);
    expect(scopeSelector('.reveal-viewport', scope)).toBe(scope);
    expect(scopeSelector('.reveal h1', scope)).toBe(`${scope} .reveal h1`);
    const css = stageThemeCss('night');
    expect(css).toContain('--r-background-color');
    // No theme can request a resource from inside the closed preview.
    for (const name of STAGE_THEMES)
      expect(stageThemeCss(name)).not.toMatch(/@font-face|@import|url\(/);
    for (const rule of css.split('\n').filter((l) => l.includes('{')))
      expect(rule.startsWith('.stage[data-stage-theme="night"]') || rule.startsWith('@media')).toBe(
        true
      );
  });

  it('scopes the "Use app colors" palettes to stages that carry the appearance', () => {
    const css = stageRoomCss();
    expect(css).toContain('.stage[data-room="dark"]');
    expect(css).toContain('--r-main-color: #fafafa');
    expect(css).not.toContain(':root');
    expect(css).not.toContain('data-cynario-room');
  });

  it('prints Grayscale and No backgrounds with the light app palette, so text stays dark', () => {
    // A dark palette only applies in Colour; on paper every stage takes the light palette.
    expect(roomSelectors(':root[data-cynario-room="dark"]')).toEqual([
      'body:not(.monochrome, .no-decoration) .stage[data-room="dark"]',
    ]);
    expect(roomSelectors(':root[data-cynario-room="light"]')).toEqual([
      '.stage[data-room="light"]',
      `${INK_SCOPE} .stage`,
    ]);
    expect(roomSelectors(':root[data-cynario-room] .reveal')).toEqual([
      '.stage[data-room] .reveal',
      `${INK_SCOPE} .stage .reveal`,
    ]);
    const css = stageRoomCss();
    expect(css).toContain(`${INK_SCOPE} .stage { color-scheme: light; --r-main-color: #18181b`);
    expect(css).toMatch(
      /body:not\(\.monochrome, \.no-decoration\) \.stage\.stage\[data-room="dark"\] \{ background/
    );
  });
});

describe('print fonts', () => {
  it('reads the faces the player loads for slides, same-origin files only', () => {
    expect(PRINT_FONT_FACES.map((f) => `${f.family} ${f.url} ${f.weight}`)).toEqual([
      'Inter /fonts/inter-latin.woff2 400 700',
      'Inter /fonts/inter-latin-ext.woff2 400 700',
      'JetBrains Mono /fonts/jetbrains-mono-latin.woff2 400 500',
      'JetBrains Mono /fonts/jetbrains-mono-latin-ext.woff2 400 500',
    ]);
    expect(PRINT_FONT_FACES.every((f) => f.unicodeRange?.startsWith('U+'))).toBe(true);
    expect(
      fontFacesFromCss(
        "@font-face { font-family: 'Far'; src: url('https://example.test/far.woff2'); }"
      )
    ).toEqual([]);
  });

  it('adds every face to the frame as a binary face', async () => {
    const added: { family: string; descriptors: FontFaceDescriptors }[] = [];
    class Face {
      constructor(
        public family: string,
        _data: ArrayBuffer,
        public descriptors: FontFaceDescriptors
      ) {
        added.push(this);
      }
      load() {
        return Promise.resolve(this);
      }
    }
    const set = new Set<unknown>();
    const win = { FontFace: Face, document: { fonts: set } } as unknown as Window;
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(new ArrayBuffer(8)));
    try {
      expect(await addPrintFonts(win)).toBe(true);
      expect(set.size).toBe(PRINT_FONT_FACES.length);
      expect(added.map((f) => f.family)).toContain('JetBrains Mono');
      expect(added[0].descriptors).toMatchObject({ weight: '400 700', style: 'normal' });
    } finally {
      fetchMock.mockRestore();
    }
  });
});

describe('printed slide frames', () => {
  const settings: PageSettings = {
    w: 794,
    h: 1123,
    margin: 48,
    ratio: 16 / 9,
    build: 'final',
    summary: false,
    notes: false,
    unvisited: false,
    title: 'Synthetic',
    scope: 'Full facilitator, private',
    footLeft: 'Run 000001',
    header: '',
    footer: '',
    extras: [],
  };
  const model = (html: string | null, reference = false): SlideAuditModel => ({
    audience: 'full-facilitator',
    summary: {
      presented: true,
      scenesVisited: 1,
      sceneCount: 1,
      slidesShown: 1,
      choicesMade: 0,
      runSeconds: 60,
      startedAt: null,
      endedAt: null,
      outcome: null,
      historicalUnavailable: false,
      route: [],
      notVisitedCount: 0,
      notVisitedTitles: [],
    },
    scenes: [
      {
        number: 1,
        title: 'Deck',
        mode: 'slides',
        ending: false,
        visit: 1,
        enteredAt: null,
        durationSeconds: null,
        isSlides: true,
        slides: [
          {
            number: '1',
            of: 1,
            // A label made from source must never reach the frame.
            title: '<svg width="100%" viewBox="0 0 1000 48"...',
            firstAt: null,
            lastAt: null,
            timesShown: 1,
            showings: [null],
            total: 1,
            frames: [
              {
                step: 0,
                html,
                text: '<svg width="100%" viewBox="0 0 1000 48"...',
                at: null,
                reference,
              },
            ],
            note: null,
          },
        ],
        slidesNote: null,
        authoredViews: false,
        referenceViews: reference,
        shownHtml: null,
        shownText: null,
        chosen: null,
        chosenUndone: false,
        notChosen: [],
        passed: [],
        sceneNote: null,
        theme: 'night',
        appColors: 'dark',
      },
    ],
  });

  it('draws the SVG inside the frame and puts the provenance note outside it, once', () => {
    const sheets = slideAuditPages(
      document,
      model(printSlideVisual(BANNER), true),
      settings
    ).sheets;
    const stages = sheets.flatMap((s) => [...s.querySelectorAll<HTMLElement>('.stage')]);
    expect(stages).toHaveLength(1);
    expect(stages[0].querySelector('svg')).not.toBeNull();
    expect(stages[0].textContent).not.toMatch(/<svg|Authored|authored deck/);
    expect(stages[0].dataset.stageTheme).toBe('night');
    expect(stages[0].dataset.room).toBe('dark');
    const text = sheets.map((s) => s.textContent).join('\n');
    expect(text.match(/drawn from the authored deck/g)).toHaveLength(1);
  });

  it('a missing visual prints a notice, never the source-derived label', () => {
    for (const result of [
      slideAuditPages(document, model(null), settings),
      slidePages(document, { model: model(null), build: 'final' }, settings),
    ]) {
      const stage = result.sheets.flatMap((s) => [...s.querySelectorAll('.stage')])[0];
      expect(stage.textContent).toBe('Slide preview unavailable');
      expect(result.sheets.map((s) => s.textContent).join('')).not.toContain('<svg');
    }
  });
});
