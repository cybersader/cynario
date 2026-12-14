import { beforeEach, describe, expect, it, vi } from 'vitest';
import { scenarioContentFingerprint } from '@/lib/learning/contentFingerprint';
import { safeEvaluate } from '@/lib/logic/evaluate';
import { buildContext, initState } from '@/lib/runtime/playerRuntime';
import {
  rebuildStateFromLog,
  recordChoice,
  startSession,
  undo,
  type PlayLog,
} from '@/lib/runtime/playLog';
import type { Scenario } from '@/types/scenario';
import {
  captureFacilitationRunContext,
  isFacilitationJson,
  isFacilitationRunContext,
} from './facilitationRunContext';
import { syntheticRunContext } from './facilitationRunContext.fixture';
import type { FacilitationRunCoordinate } from './facilitationContracts';
import type { UsablePresentationRunResult } from './presenterSession';

const AT = '2026-09-08T11:00:00.000Z';
function scenario(): Scenario {
  return {
    id: 'run-context-synthetic',
    version: '3.0',
    startNodeId: 'setup',
    meta: { title: 'Synthetic run context', created: AT, modified: AT },
    variables: [
      {
        id: 'sector',
        label: 'Authored setting',
        type: 'enum',
        enumValues: ['port', 'forest'],
        initial: 'port',
      },
      { id: 'roll', label: 'Recorded draw', type: 'number', initial: 0 },
      { id: 'input', label: 'Submitted observation', type: 'string', initial: '' },
    ],
    computed: [
      { id: 'legitimateNull', label: 'Explicit null', type: 'string', expr: null },
      { id: 'missing', label: 'Unavailable reference', type: 'string', expr: { var: 'absent' } },
      { id: 'overflow', label: 'Nonfinite result', type: 'number', expr: { '*': [1e308, 1e308] } },
    ],
    nodes: [
      {
        id: 'setup',
        type: 'decision',
        position: { x: 0, y: 0 },
        data: {
          title: 'Setup',
          content: 'Synthetic',
          sceneMode: 'decision',
          outputs: [{ id: 'go', type: 'button', label: 'Go' }],
          logic: {
            onEnter: [{ type: 'roll', var: 'roll', id: 'draw', min: 1, max: 6 }],
            onExit: [{ type: 'capture', var: 'input', from: 'eventValue' }],
          },
        },
      },
      {
        id: 'end',
        type: 'outcome',
        position: { x: 1, y: 0 },
        data: { title: 'End', content: '', sceneMode: 'decision', outputs: [] },
      },
    ],
    edges: [{ id: 'edge', source: 'setup', sourceHandle: 'go', target: 'end' }],
  };
}
async function coordinate(source: Scenario): Promise<FacilitationRunCoordinate> {
  return {
    binding: {
      scenarioId: source.id,
      schemaVersion: source.version,
      scenarioModified: source.meta.modified,
      contentFingerprint: await scenarioContentFingerprint(source),
    },
    runId: '11111111-1111-4111-8111-111111111111',
    sceneId: 'setup',
    playRevision: 1,
    modeStateRevision: 0,
    timerRevision: 0,
    eventRevision: 0,
    eventCursor: 0,
  };
}
/** Match the persisted JSON boundary, including omission of empty terminal payloads. */
function durablePlayLog(log: PlayLog): PlayLog {
  return JSON.parse(JSON.stringify(log)) as PlayLog;
}
function usable(
  source: Scenario,
  run: FacilitationRunCoordinate
): Extract<UsablePresentationRunResult, { status: 'usable' }> {
  const context = syntheticRunContext(source, run, AT);
  return {
    status: 'usable',
    binding: run.binding,
    pointer: {
      format: 'cynario-presentation-current/1',
      v: 1,
      binding: run.binding,
      runId: run.runId,
      selectedAt: AT,
    },
    facilitatedPlay: {
      format: 'cynario-facilitated-play/1',
      v: 1,
      binding: run.binding,
      runId: run.runId,
      revision: run.playRevision,
      updatedAt: AT,
      playLog: context.retainedPlayLog,
    },
    timer: context.timer.recorded,
    modeState: {
      format: 'cynario-presentation-mode-state/1',
      v: 1,
      binding: run.binding,
      runId: run.runId,
      revision: run.modeStateRevision,
      updatedAt: AT,
      state: null,
    },
    eventLog: context.shownHistory,
    completed: false,
  };
}
beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('durable facilitation run context', () => {
  it('exports ordered computed dependencies including ordinary fallback after a failed dependency', async () => {
    const source = scenario();
    source.computed = [
      { id: 'first', label: 'First computed', type: 'number', expr: { '+': [{ var: 'roll' }, 2] } },
      {
        id: 'second',
        label: 'Dependent computed',
        type: 'number',
        expr: { '*': [{ var: 'first' }, 3] },
      },
      {
        id: 'failed',
        label: 'Failed coercion',
        type: 'number',
        expr: { fn: 'toNumber', args: [{ var: 'input' }] },
      },
      {
        id: 'afterFailure',
        label: 'Runtime fallback dependency',
        type: 'number',
        expr: { '+': [{ var: 'failed' }, 5] },
      },
    ];
    const run = await coordinate(source);
    run.sceneId = 'end';
    run.playRevision = 2;
    // Valid recorded JSON with no callable primitive conversion produces a genuine evaluator failure.
    const submitted = { toString: null, valueOf: null };
    const session = recordChoice(
      source,
      startSession(source, { seed: 42 }),
      source.nodes[0].data.outputs![0],
      submitted
    );
    const resolved = usable(source, run);
    resolved.facilitatedPlay.playLog = durablePlayLog(session.log);
    const ordinary = buildContext(source, rebuildStateFromLog(source, session.log));
    expect(ordinary.vars.first).toBe(Number(ordinary.vars.roll) + 2);
    expect(ordinary.vars.second).toBe(Number(ordinary.vars.first) * 3);
    expect(ordinary.vars.failed).toBeNull();
    expect(ordinary.vars.afterFailure).toBe(5);
    const fetched = await captureFacilitationRunContext({
      scenario: source,
      coordinate: run,
      capturedAt: AT,
      resolveRun: async () => resolved,
    });
    expect(fetched.status).toBe('ok');
    if (fetched.status !== 'ok') return;
    expect(fetched.context.computed).toEqual([
      {
        id: 'first',
        label: 'First computed',
        type: 'number',
        result: { status: 'available', value: ordinary.vars.first },
      },
      {
        id: 'second',
        label: 'Dependent computed',
        type: 'number',
        result: { status: 'available', value: ordinary.vars.second },
      },
      {
        id: 'failed',
        label: 'Failed coercion',
        type: 'number',
        result: { status: 'unavailable', reason: 'evaluation-failed' },
      },
      {
        id: 'afterFailure',
        label: 'Runtime fallback dependency',
        type: 'number',
        result: { status: 'available', value: 5 },
      },
    ]);
    expect(isFacilitationRunContext(fetched.context, run, source)).toBe(true);
  });

  it('freezes a nonzero running timer at capturedAt rather than later wall time or live mutations', async () => {
    const source = scenario();
    const run = await coordinate(source);
    run.timerRevision = 3;
    const resolved = usable(source, run);
    resolved.timer.accumulatedMs = 5000;
    resolved.timer.runningSince = '2026-09-08T10:59:53.000Z';
    resolved.timer.updatedAt = resolved.timer.runningSince;
    const recorded = structuredClone(resolved.timer);
    let finish!: (value: UsablePresentationRunResult) => void;
    const pending = captureFacilitationRunContext({
      scenario: source,
      coordinate: run,
      capturedAt: AT,
      resolveRun: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-09-08T15:00:00.000Z'));
    finish(resolved);
    const fetched = await pending;
    expect(fetched.status).toBe('ok');
    if (fetched.status !== 'ok') return;
    expect(fetched.context.timer).toEqual({ recorded, elapsedMsAtCapture: 12000 });
    resolved.timer.accumulatedMs = 999999;
    resolved.timer.runningSince = null;
    expect(fetched.context.capturedAt).toBe(AT);
    expect(fetched.context.timer).toEqual({ recorded, elapsedMsAtCapture: 12000 });
    expect(isFacilitationRunContext(fetched.context, run, source)).toBe(true);
  });

  it('isolates a fresh run from both the old retained route and old durable shown history', async () => {
    const source = scenario();
    const oldRun = await coordinate(source);
    oldRun.sceneId = 'end';
    oldRun.playRevision = 2;
    oldRun.eventRevision = 2;
    oldRun.eventCursor = 2;
    const old = usable(source, oldRun);
    old.facilitatedPlay.playLog = durablePlayLog(
      recordChoice(
        source,
        startSession(source, { seed: 42 }),
        source.nodes[0].data.outputs![0],
        'OLD-RUN-ONLY-INPUT'
      ).log
    );
    const prior = await captureFacilitationRunContext({
      scenario: source,
      coordinate: oldRun,
      capturedAt: AT,
      resolveRun: async () => old,
    });
    expect(prior.status).toBe('ok');
    if (prior.status !== 'ok') return;
    expect(prior.context.retainedPlayLog.steps).toHaveLength(2);
    expect(prior.context.shownHistory.events).toHaveLength(2);
    const freshRun = await coordinate(source);
    freshRun.runId = '22222222-2222-4222-8222-222222222222';
    const fresh = usable(source, freshRun);
    const captured = await captureFacilitationRunContext({
      scenario: source,
      coordinate: freshRun,
      capturedAt: AT,
      resolveRun: async () => fresh,
    });
    expect(captured.status).toBe('ok');
    if (captured.status !== 'ok') return;
    expect(captured.context.coordinate.runId).toBe(freshRun.runId);
    expect(captured.context.retainedPlayLog.steps).toHaveLength(1);
    expect(captured.context.retainedPlayLog.steps[0].choice).toBeUndefined();
    expect(captured.context.shownHistory.run.id).toBe(freshRun.runId);
    expect(captured.context.shownHistory.events).toEqual([]);
    expect(JSON.stringify(captured.context)).not.toContain('OLD-RUN-ONLY-INPUT');
    expect(
      (
        await captureFacilitationRunContext({
          scenario: source,
          coordinate: freshRun,
          capturedAt: AT,
          resolveRun: async () => old,
        })
      ).status
    ).toBe('not-ready');
    const leakedHistory = structuredClone(fresh);
    leakedHistory.eventLog = old.eventLog;
    expect(
      (
        await captureFacilitationRunContext({
          scenario: source,
          coordinate: freshRun,
          capturedAt: AT,
          resolveRun: async () => leakedHistory,
        })
      ).status
    ).toBe('not-ready');
    const leakedRoute = structuredClone(fresh);
    leakedRoute.facilitatedPlay.playLog = old.facilitatedPlay.playLog;
    expect(
      (
        await captureFacilitationRunContext({
          scenario: source,
          coordinate: freshRun,
          capturedAt: AT,
          resolveRun: async () => leakedRoute,
        })
      ).status
    ).toBe('not-ready');
  });

  it('reconstructs authored setup, exact retained captures and computed null versus unavailable', async () => {
    const source = scenario();
    const run = await coordinate(source);
    const resolved = usable(source, run);
    const fetched = await captureFacilitationRunContext({
      scenario: source,
      coordinate: run,
      capturedAt: AT,
      resolveRun: async () => resolved,
    });
    expect(fetched.status).toBe('ok');
    if (fetched.status !== 'ok') return;
    expect(fetched.context.retainedPlayLog).toEqual(resolved.facilitatedPlay.playLog);
    expect(fetched.context.storedVariables).toContainEqual({
      id: 'sector',
      label: 'Authored setting',
      type: 'enum',
      result: { status: 'available', value: 'port' },
    });
    expect(fetched.context.computed.map((entry) => entry.result)).toEqual([
      { status: 'available', value: null },
      { status: 'unavailable', reason: 'non-json-value' },
      { status: 'unavailable', reason: 'non-json-value' },
    ]);
    expect(fetched.context.capturedAt).toBe(AT);
    expect(JSON.stringify(fetched.context)).not.toMatch(/stack|LogicError/);
    expect(isFacilitationRunContext(fetched.context, run, source)).toBe(true);
  });

  it('preserves submitted input and selected route, while undo retains the separate shown history', async () => {
    const source = scenario();
    const run = await coordinate(source);
    let session = startSession(source, { seed: 42 });
    session = recordChoice(
      source,
      session,
      source.nodes[0].data.outputs![0],
      'RECORDED-SYNTHETIC-INPUT'
    );
    run.sceneId = 'end';
    run.playRevision = 2;
    run.eventRevision = 2;
    run.eventCursor = 2;
    const current = syntheticRunContext(source, run, AT, undefined, session.log);
    expect(isFacilitationRunContext(current, run, source)).toBe(true);
    expect(current.retainedPlayLog.steps[0]).toMatchObject({
      choice: 'go',
      payload: {
        input: 'RECORDED-SYNTHETIC-INPUT',
        records: { input: { value: 'RECORDED-SYNTHETIC-INPUT', kind: 'capture', at: 'exit' } },
      },
    });
    const shown = structuredClone(current.shownHistory);
    session = undo(source, session);
    run.sceneId = 'setup';
    run.playRevision += 1;
    const undone = syntheticRunContext(source, run, AT, shown, session.log);
    expect(isFacilitationRunContext(undone, run, source)).toBe(true);
    expect(undone.shownHistory).toEqual(shown);
    expect(JSON.stringify(undone.retainedPlayLog)).not.toContain('RECORDED-SYNTHETIC-INPUT');
    expect(undone.retainedPlayLog.steps[0].payload?.records.draw).toEqual(
      current.retainedPlayLog.steps[0].payload?.records.draw
    );
    expect(undone.completeness.omissions).toContain(
      'undo-discarded-choices-and-inputs-unrecoverable'
    );
  });

  it('freezes inputs before the first await and does not observe later caller mutations', async () => {
    const source = scenario();
    const run = await coordinate(source);
    const resolved = usable(source, run);
    let finish!: (value: UsablePresentationRunResult) => void;
    const pending = captureFacilitationRunContext({
      scenario: source,
      coordinate: run,
      capturedAt: AT,
      resolveRun: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    source.variables![0].label = 'MUTATED-LABEL';
    run.playRevision += 1;
    finish(resolved);
    const result = await pending;
    expect(result.status).toBe('ok');
    if (result.status === 'ok')
      expect(result.context.storedVariables[0].label).toBe('Authored setting');
  });

  it.each([
    'play',
    'mode',
    'timer',
    'events',
    'cursor',
    'run',
    'fingerprint',
    'incomplete',
  ] as const)('refuses inconsistent %s identity or history', async (change) => {
    const source = scenario();
    const run = await coordinate(source);
    const resolved = usable(source, run);
    if (change === 'play') resolved.facilitatedPlay.revision += 1;
    if (change === 'mode') resolved.modeState.revision += 1;
    if (change === 'timer') resolved.timer.revision += 1;
    if (change === 'events') resolved.eventLog.run.revision += 1;
    if (change === 'cursor') run.eventCursor += 1;
    if (change === 'run') resolved.pointer.runId = '22222222-2222-4222-8222-222222222222';
    if (change === 'fingerprint')
      run.binding = { ...run.binding, contentFingerprint: `sha256-${'f'.repeat(64)}` };
    if (change === 'incomplete')
      resolved.eventLog.incomplete = { reason: 'event-cap', at: AT, markerPersisted: true };
    expect(
      (
        await captureFacilitationRunContext({
          scenario: source,
          coordinate: run,
          capturedAt: AT,
          resolveRun: async () => resolved,
        })
      ).status
    ).not.toBe('ok');
  });

  it('never falls back to ordinary saved play or another selected run', async () => {
    const source = scenario();
    const run = await coordinate(source);
    localStorage.setItem(
      `cynario_playlog_${source.id}`,
      JSON.stringify(startSession(source, { seed: 1 }).log)
    );
    expect(
      (await captureFacilitationRunContext({ scenario: source, coordinate: run, capturedAt: AT }))
        .status
    ).not.toBe('ok');
  });

  it('closes nested shape, labels, capture time and completeness without silent coercion', async () => {
    const source = scenario();
    const run = await coordinate(source);
    const context = syntheticRunContext(source, run, AT);
    for (const mutate of [
      (v: typeof context) => {
        (v.retainedPlayLog as unknown as Record<string, unknown>).extra = 'hidden';
      },
      (v: typeof context) => {
        v.storedVariables[0].label = 'Invented label';
      },
      (v: typeof context) => {
        v.timer.elapsedMsAtCapture += 1;
      },
      (v: typeof context) => {
        v.capturedAt = 'invalid';
      },
      (v: typeof context) => {
        v.shownHistory.incomplete = { reason: 'size-cap', at: AT, markerPersisted: true };
      },
    ]) {
      const changed = structuredClone(context);
      mutate(changed);
      expect(isFacilitationRunContext(changed, run, source)).toBe(false);
    }
    for (const nonJson of [
      undefined,
      NaN,
      Infinity,
      { nested: undefined },
      [Infinity],
      new Date(),
      new Map(),
      () => 1,
    ])
      expect(isFacilitationJson(nonJson)).toBe(false);
  });

  it('reports bounded evaluator diagnostics while preserving all ordinary results and observer isolation', () => {
    const diagnostics: string[] = [];
    expect(
      safeEvaluate(null, { vars: {} }, 'fallback', (status) => diagnostics.push(status))
    ).toBeNull();
    expect(
      safeEvaluate({ forbidden: 1 } as never, { vars: {} }, 'fallback', (status) =>
        diagnostics.push(status)
      )
    ).toBe('fallback');
    expect(diagnostics).toEqual(['evaluated', 'evaluation-failed']);
    expect(
      safeEvaluate(5, { vars: {} }, null, () => {
        throw new Error('observer');
      })
    ).toBe(5);
    const source = scenario();
    expect(
      buildContext(source, initState(source), () => {
        throw new Error('observer');
      })
    ).toEqual(buildContext(source, initState(source)));
  });
});
