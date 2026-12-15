import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@/types/scenario';
import {
  inspectSerializedLog,
  inspectSerializedLogStrict,
  recordChoice,
  startSession,
  type PlayLogSession,
} from '@/lib/runtime/playLog';
import { getNodeOutputs } from '@/types/scenario';
import {
  SOLO_RUNS_MAX,
  deleteSoloRun,
  listSoloRuns,
  readSoloRun,
  recordSoloRun,
  setSoloRunsEnabled,
} from './soloRuns';
import { listRunHistory, deleteRun } from './runHistory';
import { runReportFromSolo } from '@/lib/runExport/soloRunReport';
import { runExportCsv, runExportJson } from '@/lib/runExport/runExport';

/** Synthetic solo fixture only. */
const SECRET_NOTE = 'SECRET-SOLO-FACILITATOR-NOTE';
const TYPED = 'Front desk lead';
function scenario(): Scenario {
  return {
    id: 'solo-synthetic',
    version: '3.0',
    startNodeId: 'alert',
    meta: {
      title: 'Solo drill',
      created: '2026-09-01T00:00:00.000Z',
      modified: '2026-09-02T00:00:00.000Z',
    },
    settings: { markup: { v: 1, engine: 'markdoc' } },
    variables: [{ id: 'owner', label: 'Call owner', type: 'string', initial: '' }],
    nodes: [
      {
        id: 'alert',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Alert',
          content: 'The server is **locked**.',
          sceneMode: 'decision',
          presenterNotes: SECRET_NOTE,
          outputs: [{ id: 'go', type: 'button', label: 'Isolate' }],
        },
      },
      {
        id: 'brief',
        type: 'info',
        position: { x: 1, y: 0 },
        data: {
          title: 'Brief',
          content: '# One\n\n---\n\n# Two A\n\n--\n\n# Two B',
          sceneMode: 'slides',
          outputs: [{ id: 'next', type: 'button', label: 'Continue' }],
        },
      },
      {
        id: 'ask',
        type: 'decision',
        position: { x: 2, y: 0 },
        data: {
          title: 'Who owns it',
          content: 'Type who owns the call.',
          sceneMode: 'decision',
          logic: { onExit: [{ type: 'capture', var: 'owner', from: 'eventValue' }] },
          outputs: [{ id: 'typed', type: 'text', label: 'Answer', input: { var: 'owner' } }],
        },
      },
      {
        id: 'end',
        type: 'outcome',
        position: { x: 3, y: 0 },
        data: {
          title: 'Done',
          content: 'All clear.',
          sceneMode: 'decision',
          outputs: [],
          outcome: { type: 'success', score: 70 },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'alert', sourceHandle: 'go', target: 'brief' },
      { id: 'e2', source: 'brief', sourceHandle: 'next', target: 'ask' },
      { id: 'e3', source: 'ask', sourceHandle: 'typed', target: 'end' },
    ],
  } as unknown as Scenario;
}
const START = Date.parse('2026-10-01T09:00:00.000Z');
function play(s: Scenario, stamp = true): PlayLogSession {
  vi.setSystemTime(START);
  let session = startSession(s, { seed: 3, stampTimes: stamp });
  const choose = (minutes: number, id: string, input?: unknown) => {
    vi.setSystemTime(START + minutes * 60_000);
    const node = s.nodes.find((n) => n.id === session.nodeId)!;
    session = recordChoice(s, session, getNodeOutputs(node).find((o) => o.id === id)!, input);
  };
  choose(3, 'go');
  choose(5, 'next');
  choose(9, 'typed', TYPED);
  return session;
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('per-step times in the play log', () => {
  it('stamps every step when asked, and nothing otherwise', () => {
    const s = scenario();
    const stamped = play(s).log;
    expect(stamped.steps.map((step) => step.at)).toEqual([
      new Date(START).toISOString(),
      new Date(START + 3 * 60_000).toISOString(),
      new Date(START + 5 * 60_000).toISOString(),
      new Date(START + 9 * 60_000).toISOString(),
    ]);
    const plain = play(s, false).log;
    expect(plain.steps.every((step) => !('at' in step))).toBe(true);
  });

  it('reads older logs unchanged and drops a malformed time instead of refusing', () => {
    const s = scenario();
    const log = play(s).log;
    expect(inspectSerializedLogStrict(JSON.stringify(log)).status).toBe('ok');
    const bad = JSON.parse(JSON.stringify(log));
    bad.steps[1].at = 'yesterday';
    const read = inspectSerializedLog(JSON.stringify(bad));
    expect(read.status).toBe('ok');
    if (read.status === 'ok') expect(read.log.steps[1].at).toBeUndefined();
  });
});

describe('solo run history', () => {
  it('starts recording at the first choice and keeps one id per attempt', () => {
    const s = scenario();
    vi.setSystemTime(START);
    const opened = startSession(s, { seed: 1, stampTimes: true });
    expect(recordSoloRun(s, opened.log)).toBeNull();
    const session = play(s);
    const id = recordSoloRun(s, session.log);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(recordSoloRun(s, session.log)).toBe(id);
    const again = play(s);
    again.log.created = new Date(START + 1).toISOString();
    expect(recordSoloRun(s, again.log)).not.toBe(id);
    expect(listSoloRuns(s.id)).toHaveLength(2);
  });

  it('deletes one run, and a run deleted mid-play stays deleted', () => {
    const s = scenario();
    const session = play(s);
    const id = recordSoloRun(s, session.log)!;
    deleteSoloRun(s.id, id);
    expect(readSoloRun(s.id, id)).toBeNull();
    expect(recordSoloRun(s, session.log)).toBeNull();
    expect(listSoloRuns(s.id)).toHaveLength(0);
  });

  it('keeps at most the newest runs and can be turned off for the device', () => {
    const s = scenario();
    const log = play(s).log;
    for (let i = 0; i < SOLO_RUNS_MAX + 3; i += 1)
      recordSoloRun(s, { ...log, created: new Date(START + i).toISOString() });
    expect(listSoloRuns(s.id)).toHaveLength(SOLO_RUNS_MAX);
    setSoloRunsEnabled(false);
    expect(recordSoloRun(s, { ...log, created: 'other' })).toBeNull();
    setSoloRunsEnabled(true);
  });

  it('lists solo and presented runs together, newest first, and deletes from the list', async () => {
    const s = scenario();
    localStorage.setItem(`cynario_scenario_${s.id}`, JSON.stringify(s));
    const id = recordSoloRun(s, play(s).log)!;
    const entries = listRunHistory(s.id, s);
    expect(entries).toEqual([
      expect.objectContaining({
        kind: 'solo',
        runId: id,
        durationSeconds: 540,
        outcome: expect.objectContaining({ reached: true, score: 70 }),
        href: `/scenarios/review?id=${s.id}&solo=${id}`,
      }),
    ]);
    expect(await deleteRun(s.id, entries[0])).toBe(true);
    expect(listRunHistory(s.id, s)).toEqual([]);
  });
});

describe('solo run report', () => {
  it('records the participant view with typed answers, times and one slide numbering', () => {
    const s = scenario();
    const id = recordSoloRun(s, play(s).log)!;
    const report = runReportFromSolo({
      scenario: s,
      run: readSoloRun(s.id, id)!,
      audience: 'participant',
      exportedAt: new Date(START + 3_600_000).toISOString(),
    })!;
    const data = report.data;
    expect(data.run).toMatchObject({ kind: 'solo', durationSeconds: 540, timerSeconds: null });
    expect(data.steps.map((step) => step.durationSeconds)).toEqual([180, 120, 240, 0]);
    expect(data.steps[1].slides.map((slide) => slide.number)).toEqual(['1', '2.1', '2.2']);
    expect(data.steps[2].answers).toEqual([
      expect.objectContaining({ label: 'Call owner', kind: 'typed', value: TYPED }),
    ]);
    expect(data.outcome).toMatchObject({ reached: true, score: 70 });
    expect(report.display.stepShown[0]).toContain('<strong>locked</strong>');
    const files = runExportJson(data) + runExportCsv(data);
    expect(files).toContain(TYPED);
    expect(files).not.toContain(SECRET_NOTE);
    expect(data.variables).toBeNull();
  });

  it('draws a bound facilitator deck with the run state, never in participant history', () => {
    const s = scenario();
    s.variables!.push({ id: 'count', label: 'Count', type: 'number', initial: 7 } as never);
    s.nodes[1].data.content =
      '# Reception\nUseful plain body\n---\n# Staffing\nStaff levels: {% $count %}\n<!-- notes: Right page for {% $count %} -->';
    const id = recordSoloRun(s, play(s, false).log)!;
    const run = readSoloRun(s.id, id)!;
    const input = { scenario: s, run, exportedAt: new Date(START).toISOString() };
    const full = runReportFromSolo({ ...input, audience: 'full-facilitator' })!;
    expect(full.display.slideVisuals?.[1][0]).toContain('Useful plain body');
    // Resolved as the player showed it, notes included.
    expect(full.display.slideVisuals?.[1][1]).toContain('Staff levels: 7');
    expect(full.display.handoutNotes?.[1]).toEqual([null, 'Right page for 7']);
    expect(
      runReportFromSolo({ ...input, audience: 'participant' })!.display.handoutNotes
    ).toBeUndefined();
  });

  it('reconstructs a slide from pre-existing solo history only when its revision matches', () => {
    const s = scenario();
    s.nodes[1].data.content =
      '<svg width="800" height="400"><rect width="800" height="400" fill="navy"/></svg>\n\n<!-- notes: PRIVATE-SLIDE-NOTE -->';
    const id = recordSoloRun(s, play(s, false).log)!;
    const run = readSoloRun(s.id, id)!;
    const input = {
      scenario: s,
      run,
      audience: 'participant' as const,
      exportedAt: new Date(START).toISOString(),
    };
    const report = runReportFromSolo(input)!;
    expect(report.display.slideVisuals?.[1]).toEqual([]);
    const full = runReportFromSolo({ ...input, audience: 'full-facilitator' })!;
    expect(full.display.slideVisuals?.[1][0]).toContain('viewBox="0 0 800 400"');
    expect(JSON.stringify(report.display)).not.toContain('PRIVATE-SLIDE-NOTE');
    expect(runExportJson(report.data)).not.toContain('visualHtml');
    for (const revision of [null, '2020-01-01T00:00:00Z']) {
      const old = runReportFromSolo({
        ...input,
        audience: 'full-facilitator',
        run: { ...run, scenarioModified: revision },
      })!;
      expect(old.display.historicalVisualsUnavailable).toBe(true);
      expect(old.display.slideVisuals?.[1]).toEqual([]);
    }
  });

  it('draws every authored build step of a solo slide, since solo runs record none', () => {
    const s = scenario();
    s.nodes[1].data.content =
      '<ul><li>ALPHA</li><li class="fragment">BRAVO</li><li class="fragment">CHARLIE</li></ul>';
    const id = recordSoloRun(s, play(s, false).log)!;
    const run = readSoloRun(s.id, id)!;
    const input = {
      scenario: s,
      run,
      audience: 'full-facilitator' as const,
      exportedAt: new Date(START).toISOString(),
    };
    const steps = runReportFromSolo(input)!.display.slideStepVisuals?.[1][0];
    expect(steps?.map((f) => f.step)).toEqual([0, 1, 2]);
    expect(steps?.at(-1)?.html).toContain('CHARLIE');
    expect(
      runReportFromSolo({ ...input, audience: 'participant' })!.display.slideStepVisuals
    ).toBeUndefined();
  });

  it('adds facilitator detail only under Full facilitator', () => {
    const s = scenario();
    const id = recordSoloRun(s, play(s).log)!;
    const full = runReportFromSolo({
      scenario: s,
      run: readSoloRun(s.id, id)!,
      audience: 'full-facilitator',
      exportedAt: new Date(START).toISOString(),
    })!;
    expect(runExportJson(full.data)).toContain(SECRET_NOTE);
    expect(full.data.variables?.find((v) => v.id === 'owner')?.final).toBe(TYPED);
  });

  it('carries the Scenario version into every audience, and drops it once the Scenario changed', () => {
    const s = scenario();
    s.meta.contentVersion = '1.2';
    const id = recordSoloRun(s, play(s).log)!;
    const build = (sc: Scenario) =>
      runReportFromSolo({
        scenario: sc,
        run: readSoloRun(s.id, id)!,
        audience: 'participant',
        exportedAt: new Date(START).toISOString(),
      })!.data;
    const data = build(s);
    expect(data.scenario.contentVersion).toBe('1.2');
    expect(data.scenario.missing?.contentVersion).toBeUndefined();
    expect(runExportCsv(data).split('\r\n')[1]).toBe(
      ',,,,,,scenario,contentVersion,Scenario version,1.2,'
    );
    // A later edit (here, a new version) must not be shown against this older run.
    const edited = {
      ...s,
      meta: { ...s.meta, contentVersion: '2.0', modified: '2026-11-01T00:00:00.000Z' },
    };
    const after = build(edited);
    expect(after.scenario.contentVersion).toBeNull();
    expect(after.scenario.missing).toMatchObject({ contentVersion: 'scenario-not-matching' });
    // An older Scenario with no version is null with a reason, and the CSV value is empty.
    const plain = scenario();
    const plainId = recordSoloRun(plain, play(plain).log)!;
    const none = runReportFromSolo({
      scenario: plain,
      run: readSoloRun(plain.id, plainId)!,
      audience: 'participant',
      exportedAt: new Date(START).toISOString(),
    })!.data;
    expect(none.scenario.contentVersion).toBeNull();
    expect(none.scenario.missing).toMatchObject({ contentVersion: 'not-set' });
    expect(runExportCsv(none).split('\r\n')[1]).toBe(
      ',,,,,,scenario,contentVersion,Scenario version,,'
    );
  });

  it('shows no times for an older run saved before steps were stamped', () => {
    const s = scenario();
    const id = recordSoloRun(s, play(s, false).log)!;
    const data = runReportFromSolo({
      scenario: s,
      run: readSoloRun(s.id, id)!,
      audience: 'participant',
      exportedAt: new Date(START).toISOString(),
    })!.data;
    expect(
      data.steps.every((step) => step.enteredAt === null && step.durationSeconds === null)
    ).toBe(true);
    expect(data.steps[0].missing).toMatchObject({ enteredAt: 'not-recorded' });
    expect(data.integrity.limits.map((limit) => limit.id)).toContain('solo-no-times');
  });
});
