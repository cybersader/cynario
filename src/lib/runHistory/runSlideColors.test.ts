import { beforeEach, describe, expect, it } from 'vitest';
import {
  RUN_SLIDE_COLORS_MAX_RUNS,
  RUN_SLIDE_COLORS_MAX_VISITS,
  deleteRunSlideColors,
  readRunSlideColors,
  recordRunSlideColor,
  runSlideColorsKey,
  sceneVisitNumber,
} from './runSlideColors';
import { deleteSoloRun, recordSoloRun } from './soloRuns';
import { viewerSlideColors } from '@/components/scenario-detail/previewRunReport';
import { slideAuditModel } from '@/lib/runExport/slideAudit';
import type { RunExportV1, RunReport } from '@/lib/runExport/runExport';
import { recordChoice, startSession, type PlayLog } from '@/lib/runtime/playLog';
import { getNodeOutputs, type Scenario } from '@/types/scenario';

/** Synthetic data only. */
const SCENARIO = 'harbor-synthetic';
const LOG = '2026-12-07T09:00:00.000Z';

beforeEach(() => {
  localStorage.clear();
  document.documentElement.dataset.appTheme = 'dark';
});

describe('recorded slide colors', () => {
  it('keeps what each visit ended with, per scene and visit, and survives a reload', () => {
    recordRunSlideColor(SCENARIO, LOG, 'deck', 1, 'dark');
    // The viewer switched back to the deck's own colors before leaving the visit.
    recordRunSlideColor(SCENARIO, LOG, 'deck', 1, 'deck');
    recordRunSlideColor(SCENARIO, LOG, 'deck', 2, 'light');
    // A reload reads the same stored record.
    const read = readRunSlideColors(SCENARIO, LOG)!;
    expect(read('deck', 1)).toBe('deck');
    expect(read('deck', 2)).toBe('light');
    expect(read('deck', 3)).toBeUndefined();
    expect(readRunSlideColors(SCENARIO, 'another-log')).toBeNull();
  });

  it('stores only ids, visits and a closed set of values', () => {
    expect(recordRunSlideColor(SCENARIO, LOG, 'deck', 1, 'red' as never)).toBe(false);
    expect(recordRunSlideColor(SCENARIO, LOG, 'deck', 0, 'dark')).toBe(false);
    recordRunSlideColor(SCENARIO, LOG, 'deck', 1, 'dusk');
    const raw = localStorage.getItem(runSlideColorsKey(SCENARIO))!;
    expect(JSON.parse(raw)).toEqual({
      format: 'cynario-run-slide-colors/1',
      runs: [{ log: LOG, scenes: { '1:deck': 'dusk' } }],
    });
    // A tampered value is ignored, not trusted.
    localStorage.setItem(
      runSlideColorsKey(SCENARIO),
      JSON.stringify({
        format: 'cynario-run-slide-colors/1',
        runs: [{ log: LOG, scenes: { '1:deck': '<b>x</b>', '2:deck': 'light' } }],
      })
    );
    const read = readRunSlideColors(SCENARIO, LOG)!;
    expect(read('deck', 1)).toBeUndefined();
    expect(read('deck', 2)).toBe('light');
  });

  it('stays bounded in runs and visits', () => {
    for (let i = 0; i < RUN_SLIDE_COLORS_MAX_RUNS + 5; i++)
      recordRunSlideColor(SCENARIO, `log-${i}`, 'deck', 1, 'dark');
    expect(readRunSlideColors(SCENARIO, 'log-0')).toBeNull();
    expect(readRunSlideColors(SCENARIO, `log-${RUN_SLIDE_COLORS_MAX_RUNS + 4}`)).not.toBeNull();
    for (let v = 1; v <= RUN_SLIDE_COLORS_MAX_VISITS + 5; v++)
      recordRunSlideColor(SCENARIO, LOG, 'deck', v, 'light');
    const read = readRunSlideColors(SCENARIO, LOG)!;
    expect(read('deck', 1)).toBeUndefined();
    expect(read('deck', RUN_SLIDE_COLORS_MAX_VISITS + 5)).toBe('light');
  });

  it('counts the visit the way run reports do', () => {
    const steps = [{ nodeId: 'a' }, { nodeId: 'deck' }, { nodeId: 'a' }, { nodeId: 'deck' }];
    expect(sceneVisitNumber(steps, 'deck')).toBe(2);
    expect(sceneVisitNumber(steps, 'a')).toBeNull();
  });

  it('is deleted with its solo run', () => {
    const scenario = {
      id: SCENARIO,
      version: '3.0',
      startNodeId: 'a',
      meta: { title: 'Harbor drill', created: LOG, modified: LOG },
      nodes: [
        {
          id: 'a',
          type: 'start',
          position: { x: 0, y: 0 },
          data: {
            title: 'Start',
            content: 'Night shift.',
            sceneMode: 'decision',
            outputs: [{ id: 'go', type: 'button', label: 'Brief' }],
          },
        },
        {
          id: 'deck',
          type: 'info',
          position: { x: 1, y: 0 },
          data: { title: 'Briefing', content: '# One', sceneMode: 'slides', outputs: [] },
        },
      ],
      edges: [{ id: 'e', source: 'a', sourceHandle: 'go', target: 'deck' }],
    } as unknown as Scenario;
    let session = startSession(scenario, { seed: 1 });
    session = recordChoice(scenario, session, getNodeOutputs(scenario.nodes[0])[0]);
    const log: PlayLog = session.log;
    const runId = recordSoloRun(scenario, log)!;
    expect(runId).toBeTruthy();
    recordRunSlideColor(SCENARIO, log.created, 'deck', 1, 'dark');
    recordRunSlideColor(SCENARIO, 'another-run', 'deck', 1, 'light');
    deleteSoloRun(SCENARIO, runId);
    expect(readRunSlideColors(SCENARIO, log.created)).toBeNull();
    expect(readRunSlideColors(SCENARIO, 'another-run')).not.toBeNull();
  });

  it('deletes one run without touching another', () => {
    recordRunSlideColor(SCENARIO, LOG, 'deck', 1, 'dark');
    recordRunSlideColor(SCENARIO, 'other', 'deck', 1, 'light');
    deleteRunSlideColors(SCENARIO, LOG);
    expect(readRunSlideColors(SCENARIO, LOG)).toBeNull();
    expect(readRunSlideColors(SCENARIO, 'other')!('deck', 1)).toBe('light');
  });
});

/** A run report with one Slides scene visited twice. */
function report(kind: 'solo' | 'presented'): RunReport {
  const step = (number: number, visit: number) => ({
    number,
    scene: { id: 'deck', title: 'Briefing', mode: 'slides', visit },
    enteredAt: null,
    durationSeconds: null,
    ending: false,
    shown: { text: null, basis: null },
    slides: [],
    options: null,
    choice: null,
    answers: [],
    variablesChanged: null,
    facilitator: null,
  });
  const data = {
    format: 'cynario-run-export/1',
    exportedAt: LOG,
    audience: 'observer-safe',
    scenario: { id: SCENARIO, title: 'Harbor drill', sceneCount: 3 },
    run: { id: 'r-1', kind, startedAt: LOG, endedAt: LOG, durationSeconds: 60 },
    outcome: { reached: false, scenesVisited: 1 },
    steps: [step(1, 1), step(2, 2)],
    scenesNotPresented: null,
  } as unknown as RunExportV1;
  return {
    data,
    display: { stepShown: [null, null], stepNotes: [], supportDocuments: [] },
  } as unknown as RunReport;
}

const deviceAppColors = (on: boolean) =>
  localStorage.setItem(
    'cynario_settings',
    JSON.stringify({ viewCascade: on ? { v: 1, slides: { slideColors: 'app' } } : { v: 1 } })
  );

describe('PDF slide colors', () => {
  it('prints each visit with the colors the run recorded, whatever the device says today', () => {
    recordRunSlideColor(SCENARIO, LOG, 'deck', 1, 'light');
    recordRunSlideColor(SCENARIO, LOG, 'deck', 2, 'deck');
    deviceAppColors(false);
    const viewer = viewerSlideColors(SCENARIO, { kind: 'solo', logCreated: LOG });
    expect(slideAuditModel(report('solo'), viewer).scenes.map((s) => s.appColors)).toEqual([
      'light',
      null,
    ]);
    deviceAppColors(true);
    const again = viewerSlideColors(SCENARIO, { kind: 'solo', logCreated: LOG });
    expect(slideAuditModel(report('solo'), again).scenes.map((s) => s.appColors)).toEqual([
      'light',
      null,
    ]);
  });

  it('falls back to this device setting for a solo run with no record', () => {
    deviceAppColors(true);
    const viewer = viewerSlideColors(SCENARIO, { kind: 'solo', logCreated: 'older-run' });
    expect(slideAuditModel(report('solo'), viewer).scenes.map((s) => s.appColors)).toEqual([
      'dark',
      'dark',
    ]);
    deviceAppColors(false);
    const off = viewerSlideColors(SCENARIO, { kind: 'solo', logCreated: null });
    expect(slideAuditModel(report('solo'), off).scenes.map((s) => s.appColors)).toEqual([
      null,
      null,
    ]);
  });

  it('prints presented runs in the deck colors the participant window showed', () => {
    deviceAppColors(true);
    const viewer = viewerSlideColors(SCENARIO, { kind: 'presented' });
    expect(slideAuditModel(report('presented'), viewer).scenes.map((s) => s.appColors)).toEqual([
      null,
      null,
    ]);
    // A presented run that has a record uses it.
    recordRunSlideColor(SCENARIO, LOG, 'deck', 2, 'dusk');
    const recorded = viewerSlideColors(SCENARIO, { kind: 'presented', logCreated: LOG });
    expect(slideAuditModel(report('presented'), recorded).scenes.map((s) => s.appColors)).toEqual([
      null,
      'dusk',
    ]);
  });
});
