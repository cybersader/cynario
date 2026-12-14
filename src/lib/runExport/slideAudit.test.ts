import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunExportSlide, RunExportStep, RunExportV1, RunReport } from './runExport';
import {
  framesFor,
  groupSlides,
  slideAuditModel,
  slideCaption,
  type SlideGroup,
} from './slideAudit';
import { slideAuditPages, slidePages, type PageSettings } from './pdfPages';

/** Synthetic data only. */
const at = (m: number) => new Date(Date.UTC(2026, 11, 5, 17, m)).toISOString();
const slide = (n: number, step: number | null, minute: number): RunExportSlide => ({
  number: String(n),
  slide: n,
  stacked: null,
  buildStep: step,
  of: 3,
  title: `Slide ${n} title`,
  text: `Slide ${n} text`,
  basis: 'recorded-authored',
  shownAt: at(minute),
});

describe('groupSlides', () => {
  // Slide 1 revealed in steps 1 to 3, slide 2, then back to slide 1 at step 1.
  const events = [
    slide(1, 1, 0),
    slide(1, 2, 1),
    slide(1, 3, 2),
    slide(2, null, 3),
    slide(1, 1, 4),
  ];
  const visuals = events.map((e, i) => `<p>event ${i} ${e.number}.${e.buildStep}</p>`);
  const groups = groupSlides({ slides: events }, visuals, [4, 4, 4, 1, 4]);

  it('prints each slide once, in order of first appearance', () => {
    expect(groups.map((g) => g.number)).toEqual(['1', '2']);
    expect(groups[0].timesShown).toBe(2);
    expect(groups[1].timesShown).toBe(1);
  });

  it('keeps only the steps the run recorded, latest record per step', () => {
    expect(groups[0].frames.map((f) => f.step)).toEqual([0, 1, 2]);
    // Step 1 (index 0) was shown again last; that later record is the one drawn.
    expect(groups[0].frames[0].html).toBe(visuals[4]);
    expect(groups[0].total).toBe(4);
  });

  it('never draws an unrecorded step in any build mode', () => {
    const recorded = new Set(groups[0].frames.map((f) => f.step));
    for (const mode of ['final', 'row', 'stack'] as const)
      for (const frame of framesFor(groups[0], mode)) expect(recorded.has(frame.step)).toBe(true);
    // Finished slide is the highest step actually recorded (3 of 4), not the authored step 4.
    expect(framesFor(groups[0], 'final').map((f) => f.step)).toEqual([2]);
    expect(framesFor(groups[0], 'row')).toHaveLength(3);
    expect(framesFor(groups[0], 'stack')).toHaveLength(3);
  });

  it('skipped steps stay skipped', () => {
    const [g] = groupSlides({ slides: [slide(1, 1, 0), slide(1, 4, 1)] }, ['a', 'd'], [5, 5]);
    expect(g.frames.map((f) => f.step)).toEqual([0, 3]);
    expect(framesFor(g, 'row').map((f) => f.html)).toEqual(['a', 'd']);
  });
});

describe('slideCaption', () => {
  const group = (steps: number[], total: number | null, times = 1): SlideGroup => ({
    number: '1',
    of: 6,
    title: 'T',
    firstAt: at(0),
    lastAt: at(1),
    timesShown: times,
    showings: Array.from({ length: times }, (_, i) => at(i)),
    total,
    frames: steps.map((step) => ({ step, html: null, text: 'T', at: at(step) })),
    note: null,
  });
  it('states a finished build', () => {
    expect(slideCaption(group([0, 1, 2, 3], 4), 'observer-safe')).toBe(
      'Slide 1 of 6, built in 4 steps'
    );
  });
  it('says how far a slide was shown when the presenter moved on early', () => {
    expect(slideCaption(group([0, 1], 4), 'full-facilitator')).toBe(
      'Slide 1 of 6, shown to step 2 of 4'
    );
    // Observer-safe does not reveal how many steps were never shown.
    expect(slideCaption(group([0, 1], 4), 'observer-safe')).toBe('Slide 1 of 6, shown to step 2');
  });
  it('marks a slide shown again', () => {
    expect(slideCaption(group([0], 1, 2), 'observer-safe')).toBe('Slide 1 of 6, shown twice');
    expect(slideCaption(group([0], 1, 3), 'observer-safe')).toBe('Slide 1 of 6, shown 3 times');
  });
});

// ---- Run model and summary audience rules ----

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

function report(audience: RunExportV1['audience']): RunReport {
  const full = audience === 'full-facilitator';
  const facilitator: RunExportStep['facilitator'] = full
    ? {
        presenterNotes: 'PRIVATE-SCENE-NOTE',
        perspectiveContext: null,
        aiGuidance: null,
        slideNotes: [],
        options: [
          {
            id: 'a',
            label: 'Isolate now',
            shown: true,
            chosen: true,
            leadsTo: [{ id: 's2', title: 'Second' }],
          },
          {
            id: 'b',
            label: 'Wait and watch',
            shown: true,
            chosen: false,
            leadsTo: [{ id: 'hidden', title: 'PRIVATE-BRANCH' }],
          },
        ],
      }
    : null;
  const steps = [
    step(1, 's1', 'First', { facilitator }),
    step(2, 's2', 'Second', {
      scene: { id: 's2', title: 'Second', mode: 'slides', visit: 1 },
      options: null,
      choice: null,
      slides: [slide(1, 1, 10), slide(1, 2, 11), slide(2, null, 12)],
    }),
  ];
  const data = {
    format: 'cynario-run-export/1',
    exportedAt: at(59),
    audience,
    scenario: { id: 'syn', title: 'Synthetic drill', sceneCount: 5 },
    run: {
      id: 'r-0001',
      kind: audience === 'participant' ? 'solo' : 'presented',
      startedAt: at(0),
      endedAt: at(40),
      durationSeconds: 2400,
    },
    outcome: { reached: false, scenesVisited: 2 },
    steps,
    scenesNotPresented: full
      ? ['PRIVATE-BRANCH', 'PRIVATE-OTHER', 'PRIVATE-THIRD'].map((title) => ({
          id: title,
          title,
          content: '',
          presenterNotes: null,
        }))
      : null,
  } as unknown as RunExportV1;
  return {
    data,
    display: {
      stepShown: [null, null],
      stepNotes: [{ presenterNotes: null, perspectiveContext: null, aiGuidance: null }],
      supportDocuments: [],
      slideVisuals: [[], ['<p>one a</p>', '<p>one b</p>', '<p>two</p>']],
      slideSteps: [[], [3, 3, 1]],
    },
  };
}

describe('slideAuditModel', () => {
  it('counts grouped slides, choices and scenes', () => {
    const { summary, scenes } = slideAuditModel(report('observer-safe'));
    expect(summary.slidesShown).toBe(2);
    expect(summary.choicesMade).toBe(1);
    expect(summary.scenesVisited).toBe(2);
    expect(summary.notVisitedCount).toBe(3);
    expect(scenes[1].slides.map((g) => g.number)).toEqual(['1', '2']);
    expect(scenes[0].chosen).toBe('Isolate now');
    expect(scenes[0].notChosen).toEqual(['Wait and watch']);
  });

  it('gives Observer-safe a count only, with no titles or facilitator material', () => {
    const model = slideAuditModel(report('observer-safe'));
    expect(model.summary.notVisitedTitles).toBeNull();
    expect(model.scenes.every((s) => s.passed.length === 0 && s.sceneNote === null)).toBe(true);
    expect(JSON.stringify(model)).not.toContain('PRIVATE');
  });

  it('participant copies follow the participant rules: no slides claimed, no titles', () => {
    const model = slideAuditModel(report('participant'));
    expect(model.summary.notVisitedTitles).toBeNull();
    expect(model.summary.slidesShown).toBeNull();
    expect(model.scenes[1].slides).toEqual([]);
    expect(model.scenes[1].slidesNote).toMatch(/not which slides/);
  });

  it('marks passed branches and lists unvisited titles for Full facilitator only', () => {
    const model = slideAuditModel(report('full-facilitator'));
    expect(model.summary.notVisitedTitles).toEqual([
      'PRIVATE-BRANCH',
      'PRIVATE-OTHER',
      'PRIVATE-THIRD',
    ]);
    // Second was visited, so only the unvisited destination is a passed branch.
    expect(model.scenes[0].passed).toEqual(['PRIVATE-BRANCH']);
    expect(model.scenes[0].sceneNote).toBe('PRIVATE-SCENE-NOTE');
  });
});

describe('slideAuditPages', () => {
  const settings = (over: Partial<PageSettings> = {}): PageSettings => ({
    w: 794,
    h: 1123,
    margin: 48,
    ratio: 16 / 9,
    build: 'final',
    summary: true,
    notes: false,
    unvisited: true,
    title: 'Synthetic drill',
    scope: 'Observer-safe',
    footLeft: 'Run 000001',
    header: '',
    footer: '',
    extras: [],
    ...over,
  });
  const render = (audience: RunExportV1['audience'], over?: Partial<PageSettings>) => {
    const result = slideAuditPages(document, slideAuditModel(report(audience)), settings(over));
    return { result, text: result.sheets.map((s) => s.textContent).join('\n') };
  };

  it('Observer-safe pages show the count and never a title of an unvisited scene', () => {
    const { text } = render('observer-safe');
    expect(text).toContain('2 of 5');
    expect(text).not.toContain('PRIVATE');
    expect(text).not.toContain('Not visited from here');
  });

  it('Full facilitator pages mark passed branches and list unvisited titles', () => {
    const { text } = render('full-facilitator', { scope: 'Full facilitator, private' });
    expect(text).toContain('Not visited from here: PRIVATE-BRANCH');
    expect(text).toContain('PRIVATE-OTHER');
    expect(text).not.toContain('PRIVATE-SCENE-NOTE');
    expect(render('full-facilitator', { notes: true }).text).toContain('PRIVATE-SCENE-NOTE');
  });

  it('navigates by scene, numbered like the run data', () => {
    const { result } = render('observer-safe');
    expect(result.units.map((u) => u.label)).toEqual([
      'Run summary',
      'Scene 1 of 2',
      'Scene 2 of 2',
    ]);
  });

  it('draws recorded frames only', () => {
    const rows = render('observer-safe', { build: 'row' }).text;
    expect(rows).toContain('one a');
    expect(rows).toContain('one b');
    const finished = render('observer-safe').text;
    expect(finished).not.toContain('one a');
    expect(finished).toContain('one b');
  });
});

describe('review fixes', () => {
  const settings = (over: Partial<PageSettings> = {}): PageSettings => ({
    w: 794,
    h: 1123,
    margin: 48,
    ratio: 16 / 9,
    build: 'final',
    summary: true,
    notes: false,
    unvisited: true,
    title: 'Synthetic drill',
    scope: 'Observer-safe',
    footLeft: 'Run 000001',
    header: '',
    footer: '',
    extras: [],
    ...over,
  });
  // Slide 1 has four build steps; the presenter showed only the first two.
  const partial = (audience: RunExportV1['audience']) => {
    const r = report(audience);
    (r.data.steps[1] as unknown as { slides: RunExportSlide[] }).slides = [
      slide(1, 1, 10),
      slide(1, 2, 11),
    ];
    (r.display as unknown as { slideVisuals: string[][] }).slideVisuals = [
      [],
      ['<p>one a</p>', '<p>one b</p>'],
    ];
    (r.display as unknown as { slideSteps: number[][] }).slideSteps = [[], [4, 4]];
    return slideAuditModel(r);
  };
  const text = (sheets: readonly Element[]) => sheets.map((s) => s.textContent).join('\n');

  it('never states the step total of an unfinished build outside Full facilitator', () => {
    for (const build of ['row', 'stack'] as const) {
      const audit = text(
        slideAuditPages(document, partial('observer-safe'), settings({ build })).sheets
      );
      expect(audit).toContain('Step 2');
      expect(audit).not.toMatch(/Step \d of 4|of 4/);
      const single = text(
        slidePages(document, { model: partial('observer-safe'), build }, settings({ build })).sheets
      );
      expect(single).toMatch(/step 2/i);
      expect(single).not.toMatch(/Step \d of 4|of 4/);
      const full = text(
        slideAuditPages(document, partial('full-facilitator'), settings({ build })).sheets
      );
      expect(full).toMatch(/Step 2 of 4/);
    }
  });

  it('renders without the run summary page, and for an empty run', () => {
    const off = slideAuditPages(
      document,
      partial('full-facilitator'),
      settings({ summary: false })
    );
    expect(off.sheets.length).toBeGreaterThan(0);
    expect(off.units[0].label).not.toBe('Run summary');
    const r = report('observer-safe');
    (r.data as unknown as { steps: RunExportStep[] }).steps = [];
    (r.display as unknown as { slideVisuals: string[][]; slideSteps: number[][] }).slideVisuals =
      [];
    (r.display as unknown as { slideSteps: number[][] }).slideSteps = [];
    for (const summary of [true, false])
      expect(
        slideAuditPages(document, slideAuditModel(r), settings({ summary })).sheets.length
      ).toBeGreaterThan(0);
  });
});

describe('polish', () => {
  it('records when each separate showing started', () => {
    const [first] = groupSlides(
      { slides: [slide(1, null, 0), slide(2, null, 1), slide(1, null, 7)] },
      [],
      []
    );
    expect(first.showings).toEqual([at(0), at(7)]);
  });

  it('marks each route row with its scene type below the title, not inline', () => {
    const model = slideAuditModel(report('observer-safe'));
    expect(model.summary.route.map((r) => [r.kind, r.detail])).toEqual([
      ['decision', 'Decision'],
      ['slides', '2 slides'],
    ]);
    const sheets = slideAuditPages(document, model, {
      w: 794,
      h: 1123,
      margin: 48,
      ratio: 16 / 9,
      build: 'row',
      summary: true,
      notes: false,
      unvisited: true,
      title: 'Synthetic drill',
      scope: 'Observer-safe',
      footLeft: 'Run 000001',
      header: '',
      footer: '',
      extras: [],
    }).sheets;
    const row = sheets[0].querySelector('.route-row:not(.route-head)')!;
    expect(row.querySelector('.route-title')!.textContent).toBe('First');
    expect(row.querySelector('.route-meta svg.glyph-decision')).not.toBeNull();
    expect(row.querySelector('.route-meta')!.textContent).toBe('Decision');
    const text = sheets.map((s) => s.textContent).join('\n');
    // The run review's own wording, with its arrow icon.
    expect(text).toContain('Choice madeIsolate now');
    expect(text).toContain('Other options shown: Wait and watch');
    expect(text).not.toMatch(/Chosen|Not chosen/);
    // Every drawn step carries the time it was shown.
    const times = [...sheets.flatMap((s) => [...s.querySelectorAll('.build-frame .cap-time')])];
    expect(times.length).toBe(2);
    expect(times.every((t) => /\d/.test(t.textContent ?? ''))).toBe(true);
  });
});

describe('solo runs draw the authored build', () => {
  // A solo run records no reveal steps; the authored deck supplies every step.
  const solo = () => {
    const r = report('full-facilitator');
    (r.data.run as unknown as { kind: string }).kind = 'solo';
    (r.data.steps[1] as unknown as { slides: RunExportSlide[] }).slides = [
      { ...slide(1, null, 10), shownAt: null },
      { ...slide(2, null, 12), shownAt: null },
    ];
    (r.display as unknown as { slideVisuals: string[][] }).slideVisuals = [
      [],
      ['<p>open</p>', '<p>two</p>'],
    ];
    (r.display as unknown as { slideStepVisuals: unknown }).slideStepVisuals = [
      [],
      [
        [
          { step: 0, html: '<p>open</p>' },
          { step: 1, html: '<p>open</p><p>middle</p>' },
          { step: 2, html: '<p>open</p><p>middle</p><p>FINISHED</p>' },
        ],
        null,
      ],
    ];
    return slideAuditModel(r);
  };
  const settings = (build: 'final' | 'row' | 'stack'): PageSettings => ({
    w: 794,
    h: 1123,
    margin: 48,
    ratio: 16 / 9,
    build,
    summary: false,
    notes: false,
    unvisited: false,
    title: 'Synthetic drill',
    scope: 'Full facilitator',
    footLeft: 'Run 000001',
    header: '',
    footer: '',
    extras: [],
  });

  it('gives a built slide every authored step and leaves a plain slide alone', () => {
    const [built, plain] = solo().scenes[1].slides;
    expect(built.total).toBe(3);
    expect(built.frames.map((f) => f.step)).toEqual([0, 1, 2]);
    expect(plain.frames).toHaveLength(1);
  });

  it('prints the finished slide, or every step', () => {
    const final = slideAuditPages(document, solo(), settings('final')).sheets;
    expect(final.map((s) => s.innerHTML).join('')).toContain('FINISHED');
    expect(final.map((s) => s.textContent).join('')).toContain('Each is drawn fully built.');
    for (const build of ['row', 'stack'] as const) {
      const text = slideAuditPages(document, solo(), settings(build))
        .sheets.map((s) => s.textContent)
        .join('');
      expect(text).toContain('Step 3 of 3');
      expect(text).toContain('Every authored step is drawn.');
    }
  });
});

describe('run summary route rows fit their page', () => {
  // jsdom has no layout, so the sheet and its rows get fixed synthetic sizes: a body 310px tall,
  // route rows 37px with 6px blank padding above a 1px border (as in the paper styles).
  const BODY = 310;
  const ROW = 37;
  afterEach(() => vi.restoreAllMocks());
  const height = (node: Element): number => {
    if (node.matches('main.run-main') && node.closest('.paged-sheet')) return BODY;
    if (node.matches('.route-row')) return ROW;
    if (node.matches('.measure')) return 0;
    return 20;
  };

  it('never lets a route row (or its scene icon) run past the sheet body', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      return { height: height(this), width: 600 } as DOMRect;
    });
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((node: Element) => {
      const style = real(node);
      if (!node.matches('.route-row')) return style;
      return { ...style, paddingBottom: '6px', borderBottomWidth: '1px' } as CSSStyleDeclaration;
    });
    const base = slideAuditModel(report('observer-safe'));
    // A long synthetic route that fills the first summary page and runs onto the next.
    const route = Array.from({ length: 24 }, (_, i) => ({
      ...base.summary.route[i % 2],
      number: i + 1,
      title: `Synthetic scene ${i + 1}`,
    }));
    const model = { ...base, summary: { ...base.summary, route } };
    const sheets = slideAuditPages(document, model, {
      w: 794,
      h: 1123,
      margin: 48,
      ratio: 16 / 9,
      build: 'final',
      summary: true,
      notes: false,
      unvisited: true,
      title: 'Synthetic drill',
      scope: 'Observer-safe',
      footLeft: 'Run 000001',
      header: '',
      footer: '',
      extras: [],
    }).sheets;
    const summaryPages = sheets.filter((s) => s.querySelector('.route-row:not(.route-head)'));
    expect(summaryPages.length).toBeGreaterThan(1);
    for (const sheet of summaryPages) {
      const blocks = [...sheet.querySelector('main')!.children];
      const bottom = blocks.reduce((sum, block) => sum + height(block), 0);
      // Every row ends with its own border inside the body: nothing of it is cut off.
      expect(bottom).toBeLessThanOrEqual(BODY);
    }
    const rows = summaryPages.flatMap((s) => [
      ...s.querySelectorAll('.route-row:not(.route-head)'),
    ]);
    expect(rows).toHaveLength(24);
    expect(rows.every((row) => row.querySelector('.route-meta svg'))).toBe(true);
  });
});

describe('solo visits that recorded their slides', () => {
  const solo = (audience: RunExportV1['audience'] = 'full-facilitator') => {
    const r = report(audience);
    (r.data.run as unknown as { kind: string }).kind = 'solo';
    (r.display as unknown as { slideRecorded: boolean[] }).slideRecorded = [false, true];
    // Authored builds are present but must not replace what the visit recorded.
    (r.display as unknown as { slideStepVisuals: unknown }).slideStepVisuals = [
      [],
      [[{ step: 0, html: 'AUTHORED' }], null, null],
    ];
    return slideAuditModel(r);
  };
  const settings = (build: 'final' | 'row'): PageSettings => ({
    w: 794,
    h: 1123,
    margin: 48,
    ratio: 16 / 9,
    build,
    summary: true,
    notes: false,
    unvisited: false,
    title: 'Synthetic drill',
    scope: 'Full facilitator',
    footLeft: 'Run 000001',
    header: '',
    footer: '',
    extras: [],
  });

  it('read like a presented run: recorded steps and times, a slide count, no authored note', () => {
    const model = solo();
    const scene = model.scenes[1];
    expect(scene.authoredViews).toBe(false);
    expect(scene.slides.map((g) => g.number)).toEqual(['1', '2']);
    expect(scene.slides[0].frames.map((f) => [f.step, f.at])).toEqual([
      [0, at(10)],
      [1, at(11)],
    ]);
    expect(model.summary.slidesShown).toBe(2);
    const text = slideAuditPages(document, model, settings('row'))
      .sheets.map((s) => s.textContent)
      .join('\n');
    expect(text).not.toContain('did not record');
    expect(text).not.toContain('AUTHORED');
    expect(text).toContain('slides shown');
  });

  it('participant copies say how many slides were seen and still draw none', () => {
    const scene = solo('participant').scenes[1];
    expect(scene.slides).toEqual([]);
    expect(scene.slidesNote).toBe('You saw 2 slides in this visit. This copy does not draw them.');
  });
});
