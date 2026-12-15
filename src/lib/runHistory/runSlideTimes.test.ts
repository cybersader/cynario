import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@/types/scenario';
import { getNodeOutputs } from '@/types/scenario';
import { recordChoice, startSession, type PlayLogSession } from '@/lib/runtime/playLog';
import {
  RUN_SLIDE_TIMES_MAX_EVENTS_PER_RUN,
  RUN_SLIDE_TIMES_MAX_EVENTS_PER_VISIT,
  RUN_SLIDE_TIMES_MAX_RUNS,
  deleteRunSlideTimes,
  readRunSlideTimes,
  recordRunSlideShown,
  runSlideTimesKey,
} from './runSlideTimes';
import { deleteSoloRun, readSoloRun, recordSoloRun } from './soloRuns';
import { runReportFromSolo } from '@/lib/runExport/soloRunReport';
import { runExportJson } from '@/lib/runExport/runExport';
import { slideAuditModel } from '@/lib/runExport/slideAudit';
import { slideAuditPages, type PageSettings } from '@/lib/runExport/pdfPages';

/** Synthetic data only. */
const SCENARIO = 'slide-times-synthetic';
const LOG = '2026-12-01T09:00:00.000Z';
const t = (seconds: number) => new Date(Date.parse(LOG) + seconds * 1000).toISOString();

beforeEach(() => localStorage.clear());

describe('recording solo slide times', () => {
  it('keeps each position with its time, skipping a repeat of the last one', () => {
    recordRunSlideShown(SCENARIO, LOG, 'deck', 1, { horizontal: 0, vertical: 0 }, t(0));
    // A re-render or a reload that resumes in place reports the same position again.
    recordRunSlideShown(SCENARIO, LOG, 'deck', 1, { horizontal: 0, vertical: 0 }, t(5));
    recordRunSlideShown(SCENARIO, LOG, 'deck', 1, { horizontal: 0, vertical: 0, step: 1 }, t(9));
    recordRunSlideShown(SCENARIO, LOG, 'deck', 1, { horizontal: 1, vertical: 0 }, t(20));
    // Going back to a slide shown before is a new showing.
    recordRunSlideShown(SCENARIO, LOG, 'deck', 1, { horizontal: 0, vertical: 0, step: 1 }, t(30));
    recordRunSlideShown(SCENARIO, LOG, 'deck', 2, { horizontal: 0, vertical: 0 }, t(60));
    // Read back as a fresh page load would.
    const read = readRunSlideTimes(SCENARIO, LOG)!;
    expect(read('deck', 1)).toEqual([
      { horizontal: 0, vertical: 0, step: 0, at: t(0) },
      { horizontal: 0, vertical: 0, step: 1, at: t(9) },
      { horizontal: 1, vertical: 0, step: 0, at: t(20) },
      { horizontal: 0, vertical: 0, step: 1, at: t(30) },
    ]);
    expect(read('deck', 2)).toHaveLength(1);
    expect(read('other', 1)).toBeUndefined();
    expect(readRunSlideTimes(SCENARIO, 'another-run')).toBeNull();
  });

  it('stores only ids, positions and times, and refuses bad input', () => {
    expect(
      recordRunSlideShown(SCENARIO, LOG, 'deck', 0, { horizontal: 0, vertical: 0 }, t(0))
    ).toBe(false);
    expect(
      recordRunSlideShown(SCENARIO, LOG, 'deck', 1, { horizontal: -1, vertical: 0 }, t(0))
    ).toBe(false);
    expect(
      recordRunSlideShown(SCENARIO, LOG, 'deck', 1, { horizontal: 0, vertical: 0 }, 'not a time')
    ).toBe(false);
    recordRunSlideShown(SCENARIO, LOG, 'deck', 1, { horizontal: 2, vertical: 1, step: 3 }, t(0));
    const raw = localStorage.getItem(runSlideTimesKey(SCENARIO))!;
    expect(JSON.parse(raw)).toEqual({
      format: 'cynario-run-slide-times/1',
      runs: [{ log: LOG, visits: { '1:deck': [[2, 1, 3, t(0)]] } }],
    });
  });

  it('is bounded per visit, per run and in runs kept', () => {
    for (let i = 0; i < RUN_SLIDE_TIMES_MAX_EVENTS_PER_VISIT + 5; i++)
      recordRunSlideShown(SCENARIO, LOG, 'deck', 1, { horizontal: i, vertical: 0 }, t(i));
    const visit = readRunSlideTimes(SCENARIO, LOG)!('deck', 1)!;
    expect(visit).toHaveLength(RUN_SLIDE_TIMES_MAX_EVENTS_PER_VISIT);
    // The oldest are dropped, so the record keeps how the visit ended.
    expect(visit.at(-1)!.horizontal).toBe(RUN_SLIDE_TIMES_MAX_EVENTS_PER_VISIT + 4);

    for (let v = 2; v <= 8; v++)
      for (let i = 0; i < RUN_SLIDE_TIMES_MAX_EVENTS_PER_VISIT; i++)
        recordRunSlideShown(SCENARIO, LOG, 'deck', v, { horizontal: i, vertical: 0 }, t(i));
    const read = readRunSlideTimes(SCENARIO, LOG)!;
    let total = 0;
    for (let v = 1; v <= 8; v++) total += read('deck', v)?.length ?? 0;
    expect(total).toBe(RUN_SLIDE_TIMES_MAX_EVENTS_PER_RUN);
    expect(read('deck', 8)).toHaveLength(RUN_SLIDE_TIMES_MAX_EVENTS_PER_VISIT);
    expect(read('deck', 1)).toBeUndefined();

    for (let r = 0; r < RUN_SLIDE_TIMES_MAX_RUNS + 3; r++)
      recordRunSlideShown(SCENARIO, `log-${r}`, 'deck', 1, { horizontal: 0, vertical: 0 }, t(r));
    expect(readRunSlideTimes(SCENARIO, 'log-0')).toBeNull();
    expect(readRunSlideTimes(SCENARIO, `log-${RUN_SLIDE_TIMES_MAX_RUNS + 2}`)).not.toBeNull();
  });

  it('deletes one run without touching the others', () => {
    recordRunSlideShown(SCENARIO, LOG, 'deck', 1, { horizontal: 0, vertical: 0 }, t(0));
    recordRunSlideShown(SCENARIO, 'other', 'deck', 1, { horizontal: 1, vertical: 0 }, t(0));
    deleteRunSlideTimes(SCENARIO, LOG);
    expect(readRunSlideTimes(SCENARIO, LOG)).toBeNull();
    expect(readRunSlideTimes(SCENARIO, 'other')!('deck', 1)).toHaveLength(1);
  });
});

// ---- Solo run report from recorded slide times ----

const BUILT =
  '<ul><li>ALPHA</li><li class="fragment">BRAVO</li><li class="fragment">CHARLIE</li></ul>';
function scenario(content = `${BUILT}\n\n---\n\n# Two A\n\n--\n\n# Two B`): Scenario {
  return {
    id: SCENARIO,
    version: '3.0',
    startNodeId: 'alert',
    meta: {
      title: 'Slide times drill',
      created: '2026-09-01T00:00:00.000Z',
      modified: '2026-09-02T00:00:00.000Z',
    },
    settings: { markup: { v: 1, engine: 'legacy' } },
    variables: [
      { id: 'rw_good', label: 'Good', type: 'boolean', initial: false },
      { id: 'rw_mixed', label: 'Mixed', type: 'boolean', initial: false },
      { id: 'rw_bad', label: 'Bad', type: 'boolean', initial: false },
      { id: 'rw_unset', label: 'Unset', type: 'boolean', initial: false },
    ],
    nodes: [
      {
        id: 'alert',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Alert',
          content: 'The server is locked.',
          sceneMode: 'decision',
          outputs: [{ id: 'go', type: 'button', label: 'Isolate' }],
        },
      },
      {
        id: 'brief',
        type: 'info',
        position: { x: 1, y: 0 },
        data: {
          title: 'Brief',
          content,
          sceneMode: 'slides',
          outputs: [{ id: 'next', type: 'button', label: 'Continue' }],
        },
      },
      {
        id: 'end',
        type: 'outcome',
        position: { x: 2, y: 0 },
        data: { title: 'Done', content: 'All clear.', sceneMode: 'decision', outputs: [] },
      },
    ],
    edges: [
      { id: 'e1', source: 'alert', sourceHandle: 'go', target: 'brief' },
      { id: 'e2', source: 'brief', sourceHandle: 'next', target: 'end' },
    ],
  } as unknown as Scenario;
}
const START = Date.parse('2026-10-01T09:00:00.000Z');
const min = (m: number) => new Date(START + m * 60_000).toISOString();
function play(s: Scenario): PlayLogSession {
  vi.setSystemTime(START);
  let session = startSession(s, { seed: 3, stampTimes: true });
  const choose = (minutes: number, id: string) => {
    vi.setSystemTime(START + minutes * 60_000);
    const node = s.nodes.find((n) => n.id === session.nodeId)!;
    session = recordChoice(s, session, getNodeOutputs(node).find((o) => o.id === id)!);
  };
  choose(3, 'go');
  choose(8, 'next');
  return session;
}
const settings = (build: 'final' | 'row'): PageSettings => ({
  w: 794,
  h: 1123,
  margin: 48,
  ratio: 16 / 9,
  build,
  summary: true,
  notes: false,
  unvisited: false,
  title: 'Slide times drill',
  scope: 'Full facilitator',
  footLeft: 'Run 000001',
  header: '',
  footer: '',
  extras: [],
});

describe('solo run report with recorded slide times', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => vi.useRealTimers());

  /** Plays the run, recording what the Player would while the Slides scene is on screen. */
  function recordedRun(s = scenario()) {
    const log = play(s).log;
    const shown = (m: number, horizontal: number, vertical: number, step?: number) =>
      recordRunSlideShown(s.id, log.created, 'brief', 1, { horizontal, vertical, step }, min(m));
    shown(3, 0, 0);
    shown(4, 0, 0, 1);
    shown(5, 0, 0, 2);
    shown(6, 1, 0);
    shown(7, 1, 1);
    const id = recordSoloRun(s, log)!;
    return { s, id, run: readSoloRun(s.id, id)! };
  }

  it('lists each slide and build step with the time it was shown', () => {
    const { s, run } = recordedRun();
    const report = runReportFromSolo({
      scenario: s,
      run,
      audience: 'full-facilitator',
      exportedAt: min(60),
    })!;
    const slides = report.data.steps[1].slides;
    expect(slides.map((x) => [x.number, x.buildStep, x.shownAt])).toEqual([
      ['1', null, min(3)],
      ['1', 2, min(4)],
      ['1', 3, min(5)],
      ['2.1', null, min(6)],
      ['2.2', null, min(7)],
    ]);
    expect(slides.every((x) => !x.missing?.shownAt)).toBe(true);
    expect(report.display.slideRecorded).toEqual([false, true, false]);
    expect(report.display.slideVisuals?.[1][2]).toContain('CHARLIE');
    expect(report.display.slideVisuals?.[1][0]).not.toContain('CHARLIE');
    expect(report.display.slideSteps?.[1]).toEqual([3, 3, 3, 1, 1]);
    expect(report.data.integrity.limits.map((l) => l.id)).not.toContain('solo-slides');

    const model = slideAuditModel(report);
    const scene = model.scenes[1];
    expect(scene.authoredViews).toBe(false);
    expect(scene.slides.map((g) => g.number)).toEqual(['1', '2.1', '2.2']);
    expect(scene.slides[0].frames.map((f) => [f.step, f.at])).toEqual([
      [0, min(3)],
      [1, min(4)],
      [2, min(5)],
    ]);
    expect(model.summary.slidesShown).toBe(3);

    // The PDF pages carry a time on every drawn step and no "did not record" line.
    const sheets = slideAuditPages(document, model, settings('row')).sheets;
    const text = sheets.map((sheet) => sheet.textContent).join('\n');
    expect(text).not.toContain('did not record');
    expect(text).toContain('3 slides shown');
    // Three build steps of slide 1, then one caption each for 2.1 and 2.2.
    const steps = sheets.flatMap((sheet) => [...sheet.querySelectorAll('.build-frame .cap-time')]);
    expect(steps).toHaveLength(3);
    const times = sheets.flatMap((sheet) => [...sheet.querySelectorAll('.cap-time')]);
    expect(times).toHaveLength(5);
    expect(times.every((time) => /\d/.test(time.textContent ?? ''))).toBe(true);
    // Finished slide mode draws the highest step shown.
    const final = slideAuditPages(document, model, settings('final'))
      .sheets.map((sheet) => sheet.innerHTML)
      .join('');
    expect(final).toContain('CHARLIE');
  });

  it('participant copies keep slide times in the data and draw no slides', () => {
    const { s, run } = recordedRun();
    const report = runReportFromSolo({
      scenario: s,
      run,
      audience: 'participant',
      exportedAt: min(60),
    })!;
    expect(report.data.steps[1].slides.map((x) => x.shownAt)).toContain(min(6));
    expect(report.display.slideVisuals?.[1]).toEqual([]);
    expect(runExportJson(report.data)).not.toContain('CHARLIE');
    const scene = slideAuditModel(report).scenes[1];
    expect(scene.slides).toEqual([]);
    expect(scene.slidesNote).toBe('You saw 3 slides in this visit. This copy does not draw them.');
  });

  it('falls back to the authored slides for a visit with no record (older runs)', () => {
    const s = scenario();
    const id = recordSoloRun(s, play(s).log)!;
    const report = runReportFromSolo({
      scenario: s,
      run: readSoloRun(s.id, id)!,
      audience: 'full-facilitator',
      exportedAt: min(60),
    })!;
    expect(report.data.steps[1].slides.map((x) => [x.number, x.shownAt])).toEqual([
      ['1', null],
      ['2.1', null],
      ['2.2', null],
    ]);
    expect(report.display.slideRecorded).toEqual([false, false, false]);
    expect(report.display.slideStepVisuals?.[1][0]?.map((f) => f.step)).toEqual([0, 1, 2]);
    expect(report.data.integrity.limits.map((l) => l.id)).toContain('solo-slides');
    const model = slideAuditModel(report);
    expect(model.scenes[1].authoredViews).toBe(true);
    expect(model.summary.slidesShown).toBeNull();
    const text = slideAuditPages(document, model, settings('final'))
      .sheets.map((sheet) => sheet.textContent)
      .join('\n');
    expect(text).toContain('this run did not record which were seen');
  });

  it('deleting the solo run deletes its slide times', () => {
    const { s, id, run } = recordedRun();
    expect(readRunSlideTimes(s.id, run.playLog.created)).not.toBeNull();
    deleteSoloRun(s.id, id);
    expect(readRunSlideTimes(s.id, run.playLog.created)).toBeNull();
  });
});

describe('solo run PDF draws the conditional band a bound slide showed', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => vi.useRealTimers());

  // Synthetic briefing-v1 slide whose body band is chosen by conditionals.
  const BRIEFING = [
    '---',
    'theme: briefing-v1',
    '---',
    '',
    '<svg width="100%" viewBox="0 0 1000 44" role="img" aria-label="STORY UPDATE"><rect width="1000" height="44" rx="12" fill="#1d2b3a"/><text x="24" y="27" font-size="13" fill="#ffd54a">STORY UPDATE</text></svg>',
    '',
    'Saturday: counsel reads the messages',
    '====================================',
    '',
    '{% if rw_good %}',
    '<div class="briefing-scene"><p>GOOD BAND TEXT</p></div>',
    '{% endif %}{% if rw_mixed %}',
    '<div class="briefing-scene"><p>MIXED BAND TEXT</p></div>',
    '{% endif %}{% if rw_bad %}',
    '<div class="briefing-scene"><p>BAD BAND TEXT</p></div><blockquote><p>BAD QUOTE</p></blockquote>',
    '{% endif %}{% if rw_unset %}',
    '<p class="briefing-caption">Facilitator: this slide depends on an earlier choice.</p>',
    '{% endif %}',
    '<aside class="notes"><ul><li>note</li></ul></aside>',
  ].join('\n');

  const visualFor = (flag: string, recorded: boolean) => {
    localStorage.clear();
    const s = scenario(BRIEFING);
    s.variables!.find((v) => v.id === flag)!.initial = true;
    const log = play(s).log;
    if (recorded)
      recordRunSlideShown(s.id, log.created, 'brief', 1, { horizontal: 0, vertical: 0 }, min(4));
    const id = recordSoloRun(s, log)!;
    const report = runReportFromSolo({
      scenario: s,
      run: readSoloRun(s.id, id)!,
      audience: 'full-facilitator',
      exportedAt: min(60),
    })!;
    return report.display.slideVisuals?.[1][0] ?? '';
  };

  for (const recorded of [false, true])
    it(`prints the band from the run's state (${recorded ? 'recorded' : 'older'} run)`, () => {
      const bad = visualFor('rw_bad', recorded);
      expect(bad).toContain('Saturday: counsel reads the messages');
      expect(bad).toContain('BAD BAND TEXT');
      expect(bad).toContain('BAD QUOTE');
      expect(bad).not.toContain('GOOD BAND TEXT');
      expect(bad).not.toContain('MIXED BAND TEXT');
      expect(bad).not.toContain('{%');
      const unset = visualFor('rw_unset', recorded);
      expect(unset).toContain('Facilitator: this slide depends on an earlier choice.');
      expect(unset).not.toContain('BAD BAND TEXT');
    });
});
