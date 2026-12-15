import { beforeEach, describe, expect, it } from 'vitest';
import { PLAY_LOG_VERSION, saveLog, type PlayLog } from '@/lib/runtime/playLog';
import type { Scenario } from '@/types/scenario';
import { readCurrentRun } from './readCurrentRun';

const scenario: Scenario = {
  id: 'run-home',
  version: '2',
  startNodeId: 'start',
  meta: {
    title: 'Run projection',
    created: '2026-08-24T00:00:00.000Z',
    modified: '2026-08-24T12:00:00.000Z',
  },
  nodes: [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 0 },
      data: { title: 'Opening', content: '', outputs: [{ id: 'finish', type: 'button' }] },
    },
    {
      id: 'end',
      type: 'outcome',
      position: { x: 200, y: 0 },
      data: {
        title: 'Contained',
        content: '',
        outputs: [],
        outcome: { type: 'success', score: 0 },
      },
    },
  ],
  edges: [{ id: 'finish', source: 'start', target: 'end', sourceHandle: 'finish' }],
};

function log(steps: PlayLog['steps'], scenarioModified = scenario.meta.modified): PlayLog {
  return {
    v: PLAY_LOG_VERSION,
    scenarioId: scenario.id,
    undoModel: 'linear',
    seed: 123,
    startNodeId: 'start',
    steps,
    created: '2026-08-24T12:01:00.000Z',
    modified: '2026-08-24T12:02:00.000Z',
    scenarioModified,
  };
}

beforeEach(() => localStorage.clear());

describe('Scenario Home current-run projection', () => {
  it('omits an absent run and exposes only the minimized contract', () => {
    const projection = readCurrentRun(scenario);
    expect(projection).toEqual({
      status: 'none',
      startedAt: null,
      lastActivityAt: null,
      stepCount: 0,
      currentScene: null,
      outcome: null,
      score: null,
      actionLabel: 'Play',
    });
    expect(Object.keys(projection).sort()).toEqual(
      [
        'actionLabel',
        'currentScene',
        'lastActivityAt',
        'outcome',
        'score',
        'startedAt',
        'status',
        'stepCount',
      ].sort()
    );
  });

  it('classifies in-progress and complete runs through runtime replay', () => {
    expect(saveLog(log([{ nodeId: 'start' }]))).toBe(true);
    expect(readCurrentRun(scenario)).toMatchObject({
      status: 'in-progress',
      stepCount: 1,
      currentScene: { id: 'start', title: 'Opening' },
      outcome: null,
      actionLabel: 'Resume',
    });

    expect(saveLog(log([{ nodeId: 'start', choice: 'finish' }, { nodeId: 'end' }]))).toBe(true);
    expect(readCurrentRun(scenario)).toMatchObject({
      status: 'complete',
      stepCount: 2,
      currentScene: { id: 'end', title: 'Contained' },
      outcome: { label: 'Contained', type: 'success' },
      score: 0,
      actionLabel: 'View result',
    });
  });

  it('keeps stale and unreadable logs distinct without returning their contents', () => {
    expect(saveLog(log([{ nodeId: 'start' }], '2026-08-23T00:00:00.000Z'))).toBe(true);
    expect(readCurrentRun(scenario)).toMatchObject({ status: 'stale', actionLabel: 'Resume' });

    localStorage.setItem(`cynario_playlog_${scenario.id}`, '{not-json');
    expect(readCurrentRun(scenario)).toEqual({
      status: 'unreadable',
      startedAt: null,
      lastActivityAt: null,
      stepCount: 0,
      currentScene: null,
      outcome: null,
      score: null,
      actionLabel: 'Start over',
    });
  });
});
