import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@/types/scenario';
import { getNodeOutputs } from '@/types/scenario';
import { recordChoice, startSession } from '@/lib/runtime/playLog';
import { readSoloRun, recordSoloRun } from '@/lib/runHistory/soloRuns';
import { runReportFromSolo, type SoloRunAudience } from './soloRunReport';
import { runExportCsv, runExportJson } from './runExport';
import { printBodyHtml, printSlideVisual } from './printSlideVisual';
import { renderStaticScenarioBody } from './staticReportVisual';

/** Synthetic data only. Reports rebuilt with the run's state, as the player showed it. */
type Engine = 'legacy' | 'markdoc' | null;
interface Fixture {
  engine?: Engine;
  title?: string;
  body?: string;
  deck?: string;
  notes?: string;
  support?: string;
}
function scenario(f: Fixture): Scenario {
  return {
    id: 'state-rendering-synthetic',
    version: '3.0',
    startNodeId: 'open',
    meta: {
      title: 'State drill',
      created: '2026-09-01T00:00:00.000Z',
      modified: '2026-09-02T00:00:00.000Z',
    },
    ...(f.engine ? { settings: { markup: { v: 1, engine: f.engine } } } : {}),
    variables: [
      { id: 'breach', label: 'Breach', type: 'boolean', initial: false },
      { id: 'rw_bad', label: 'Bad', type: 'boolean', initial: true },
      { id: 'score', label: 'Score', type: 'number', initial: 92 },
    ],
    facilitation: f.support ? { supportDocuments: [{ title: 'Guide', content: f.support }] } : {},
    nodes: [
      {
        id: 'open',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: f.title ?? 'Opening',
          content: f.body ?? 'Plain opening.',
          sceneMode: 'decision',
          presenterNotes: f.notes ?? '',
          outputs: [{ id: 'go', type: 'button', label: 'Go' }],
        },
      },
      {
        id: 'deck',
        type: 'info',
        position: { x: 1, y: 0 },
        data: {
          title: 'Briefing',
          content: f.deck ?? '# Plain slide',
          sceneMode: 'slides',
          outputs: [],
        },
      },
    ],
    edges: [{ id: 'e1', source: 'open', sourceHandle: 'go', target: 'deck' }],
  } as unknown as Scenario;
}
const START = Date.parse('2026-10-01T09:00:00.000Z');
function report(f: Fixture, audience: SoloRunAudience = 'full-facilitator') {
  const s = scenario(f);
  vi.setSystemTime(START);
  let session = startSession(s, { seed: 1, stampTimes: true });
  vi.setSystemTime(START + 60_000);
  session = recordChoice(s, session, getNodeOutputs(s.nodes[0])[0]);
  const id = recordSoloRun(s, session.log)!;
  return runReportFromSolo({
    scenario: s,
    run: readSoloRun(s.id, id)!,
    audience,
    exportedAt: new Date(START + 3_600_000).toISOString(),
    slideTimes: null,
  })!;
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => vi.useRealTimers());

describe('slide labels never carry an unseen branch (participant copies)', () => {
  it('labels a legacy conditional heading with the arm the player saw', () => {
    const deck =
      '## {% if breach %}Breach confirmed: answer is B{% else %}All clear{% endif %}\n\nBody text';
    const r = report({ engine: 'legacy', deck }, 'participant');
    expect(r.data.steps[1].slides[0].title).toBe('All clear');
    const files = runExportJson(r.data) + runExportCsv(r.data);
    expect(files).not.toContain('Breach confirmed');
    expect(files).not.toContain('{%');
  });

  it('a Markdoc conditional heading never lists both arms', () => {
    const deck =
      '## {% if $breach %}Breach confirmed: answer is B{% else /%}All clear{% /if %}\n\nBody text';
    const r = report({ engine: 'markdoc', deck }, 'participant');
    const files = runExportJson(r.data) + runExportCsv(r.data);
    expect(files).not.toContain('Breach confirmed');
    expect(files).not.toContain('{%');
  });

  it('labels nothing rather than guess when the engine is unknown and engines disagree', () => {
    const deck = '## Score {{ score }}';
    const r = report({ engine: null, deck }, 'participant');
    const slide = r.data.steps[1].slides[0];
    expect(slide.title).toBeNull();
    expect(slide.missing?.title).toBe('engine-not-reconstructable');
  });
});

describe('facilitator notes and support documents read with the run state', () => {
  it('prints the note arm for the state at that visit', () => {
    const notes = '{% if rw_bad %}BAD NOTE {{ score }}{% else %}GOOD NOTE{% endif %}';
    const html = report({ engine: 'legacy', notes }).display.stepNotes[0].presenterNotes ?? '';
    expect(html).toContain('BAD NOTE 92');
    expect(html).not.toContain('GOOD NOTE');
  });

  it('says the preview is unavailable rather than print a wrong branch', () => {
    const notes = 'Score is {{ score }}';
    const html = report({ engine: null, notes }).display.stepNotes[0].presenterNotes ?? '';
    expect(html).toContain('Preview unavailable without the run state.');
    expect(html).not.toContain('{{');
  });

  it('support documents read with the state where the run ended', () => {
    const support = '{% if rw_bad %}BAD GUIDE{% else %}GOOD GUIDE{% endif %}';
    const html = report({ engine: 'legacy', support }).display.supportDocuments?.[0] ?? '';
    expect(html).toContain('BAD GUIDE');
    expect(html).not.toContain('GOOD GUIDE');
  });
});

describe('scene titles read with the run state', () => {
  it('resolves a bound title, also on the narrative map', () => {
    const r = report({ engine: 'legacy', title: 'Score {{ score }}' });
    expect(r.data.steps[0].scene.title).toBe('Score 92');
    const map = r.display.narrativeMap!;
    expect(map.topology.scenes.find((s) => s.id === 'open')!.title).toBe('Score 92');
  });

  it('withholds a bound title and body when no engine was declared and engines disagree', () => {
    const r = report({ engine: null, title: 'Score {{ score }}', body: 'Body score {{ score }}' });
    expect(r.data.steps[0].scene.title).toBeNull();
    expect(r.data.steps[0].missing?.['scene.title']).toBe('engine-not-reconstructable');
    expect(r.data.steps[0].shown.text).toBeNull();
    expect(r.data.steps[0].missing?.shown).toBe('engine-not-reconstructable');
  });
});

describe('Full facilitator decision bodies print what the player showed', () => {
  const body = [
    'Intro',
    '',
    '```js',
    'let alpha = 1;',
    '```',
    '',
    '| a | b |',
    '|:-:|--:|',
    '| 1 | 2 |',
    '',
    '![network diagram](https://example.invalid/x.png)',
  ].join('\n');

  for (const engine of ['legacy', 'markdoc'] as const)
    it(`code with a language, aligned tables and images (${engine})`, () => {
      const html = report({ engine, body }).display.stepShown[0] ?? '';
      expect(html).toContain('let alpha = 1;');
      expect(html).toContain('<table>');
      expect(html).toContain('Image: network diagram');
      expect(html).not.toMatch(/language-|align|<img|style=/);
    });

  it('participant copies keep the strict check', () => {
    const r = report({ engine: 'markdoc', body }, 'participant');
    expect(r.display.stepShown[0]).toBeNull();
    expect(r.data.steps[0].missing?.shown).toBe('not-audience-displayable');
  });

  it('the scene appendix reduces the same content', () => {
    const html = renderStaticScenarioBody(body, 'markdoc', new Set());
    expect(html).toContain('let alpha = 1;');
    expect(html).toContain('Image: network diagram');
  });

  it('drops author styling, classes and comments instead of the page', () => {
    const html = printBodyHtml(
      '<p class="my-card" style="color:red">Card <!-- hidden --><span align="center">text</span></p>'
    );
    expect(html).toBe('<p>Card <span>text</span></p>');
  });
});

describe('print leaves a short line for media it cannot show', () => {
  it('slides', () => {
    const html = printSlideVisual(
      '# Title\n\n<video src="clip.mp4"></video>\n\n<audio src="tone.mp3"></audio>'
    );
    expect(html).toContain('Video not included in print');
    expect(html).toContain('Audio not included in print');
  });

  it('decision bodies', () => {
    const html = printBodyHtml('<p>Watch</p><video src="clip.mp4"></video>');
    expect(html).toContain('Video not included in print');
  });
});
