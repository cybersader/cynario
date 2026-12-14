import { beforeEach, describe, expect, it } from 'vitest';
import type { PlayLog } from '@/lib/runtime/playLog';
import type { Scenario, ScenarioNode } from '@/types/scenario';
import { projectDecisionShown } from './decisionProjection';
import {
  PRESENTATION_EVENT_LOG_FORMAT,
  PRESENTATION_EVENT_LOG_FORMAT_V1,
  PRESENTATION_EVENT_LOG_FORMAT_V2,
  PRESENTATION_EVENT_LOG_VERSION,
  PRESENTATION_EVENT_LOG_VERSION_V1,
  PRESENTATION_EVENT_LOG_VERSION_V2,
  PRESENTATION_EVENT_MAX_BYTES,
  PRESENTATION_EVENT_MAX_EVENTS,
  clearPresentationRun,
  clearPresentationRuns,
  createPresentationRun,
  inspectSerializedPresentationRun,
  listPresentationRuns,
  openPresentationRecorder,
  presentationRouteIdentityFromPlayLog,
  presentationRunBinding,
  presentationRunIndexStorageKey,
  presentationRunStorageKey,
  readPresentationRun,
  sceneEnteredData,
  serializePresentationRun,
  type PresentationEventLogV3,
  type PresentationOccurrenceCommit,
  type PresentationRouteIdentity,
  type PresentationRunBinding,
} from './presentationEventLog';

const CREATED = '2026-08-28T10:00:00.000Z';
const LATER = '2026-08-28T10:02:00.000Z';
const EARLIER = '2026-08-28T09:00:00.000Z';
const RUN_ID = '11111111-1111-4111-8111-111111111111';
function node(id = 'decision', mode: ScenarioNode['data']['sceneMode'] = 'decision'): ScenarioNode {
  return {
    id,
    type: 'node',
    position: { x: 0, y: 0 },
    data: {
      title: 'SECRET TITLE',
      content: 'SECRET PROSE',
      presenterNotes: 'SECRET NOTES',
      sceneMode: mode,
    },
  };
}
function scenario(modified = CREATED): Scenario {
  return {
    id: 'scenario-1',
    version: '2.1',
    meta: { title: 'SECRET SCENARIO', created: CREATED, modified },
    startNodeId: 'decision',
    nodes: [node(), node('slides', 'slides')],
    edges: [],
  };
}
function route(choice: string | null = null, sceneId = 'decision'): PresentationRouteIdentity {
  return {
    playCreatedAt: CREATED,
    playSeed: 42,
    startNodeId: 'decision',
    route: [{ nodeId: sceneId, choice }],
  };
}
function commit(
  identity = route(),
  occurredAt = LATER,
  scene = node(identity.route.at(-1)!.nodeId)
): PresentationOccurrenceCommit {
  return {
    route: identity,
    scene: sceneEnteredData(scene),
    decision:
      scene.data.sceneMode === 'decision'
        ? projectDecisionShown(scene, [
            {
              outputId: 'out-1',
              control: 'choice',
              visible: true,
              enabled: true,
              surface: 'scene-content',
              placement: 'inline',
            },
          ])
        : null,
    occurredAt,
  };
}
function slide(horizontal: number, vertical: number) {
  return {
    sceneId: 'slides',
    sceneMode: 'slides' as const,
    position: { horizontal, vertical },
  };
}
function slidesOccurrence(
  identity = route(null, 'slides'),
  occurredAt = LATER
): PresentationOccurrenceCommit {
  return {
    route: identity,
    scene: sceneEnteredData(node('slides', 'slides')),
    slide: slide(0, 0),
    occurredAt,
  };
}
async function recorder(options: Parameters<typeof openPresentationRecorder>[2] = {}) {
  expect(
    (await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: CREATED })).status
  ).toBe('created');
  const opened = await openPresentationRecorder(scenario(), RUN_ID, options);
  if (opened.status !== 'ok') throw new Error(opened.status);
  return opened.recorder;
}
function stored(): PresentationEventLogV3 {
  return JSON.parse(localStorage.getItem(presentationRunStorageKey('scenario-1', RUN_ID))!);
}
function frozenV1Raw(binding: PresentationRunBinding, runId = RUN_ID): string {
  const occurrenceKey = `sha256-${'a'.repeat(64)}`;
  return JSON.stringify({
    format: PRESENTATION_EVENT_LOG_FORMAT_V1,
    v: PRESENTATION_EVENT_LOG_VERSION_V1,
    binding,
    run: { id: runId, revision: 1, createdAt: CREATED, updatedAt: LATER },
    events: [
      {
        seq: 1,
        eventId: `${runId}:1`,
        occurrence: 1,
        occurrenceId: `${runId}:occurrence:1`,
        occurrenceKey,
        occurredAt: LATER,
        type: 'scene.entered',
        data: { sceneId: 'decision', sceneMode: 'decision' },
      },
      {
        seq: 2,
        eventId: `${runId}:2`,
        occurrence: 1,
        occurrenceId: `${runId}:occurrence:1`,
        occurrenceKey,
        occurredAt: LATER,
        type: 'decision.shown',
        data: {
          sceneId: 'decision',
          sceneMode: 'decision',
          outputs: [
            {
              outputId: 'out-1',
              control: 'choice',
              enabled: true,
              surface: 'scene-content',
              placement: 'inline',
            },
          ],
        },
      },
    ],
    incomplete: null,
  });
}
function storeIndex(runIds: string[]): void {
  localStorage.setItem(
    presentationRunIndexStorageKey('scenario-1'),
    JSON.stringify({
      format: 'cynario-presentation-events-index/1',
      scenarioId: 'scenario-1',
      runIds,
    })
  );
}
beforeEach(() => localStorage.clear());

describe('strict reads and lifecycle', () => {
  it('preserves corrupt and future bytes and rejects exact-key violations', async () => {
    const key = presentationRunStorageKey('scenario-1', RUN_ID);
    localStorage.setItem(key, '{bad');
    expect(readPresentationRun('scenario-1', RUN_ID)).toEqual({ status: 'corrupt' });
    expect(localStorage.getItem(key)).toBe('{bad');
    const future = JSON.stringify({ format: 'cynario-presentation-events/4', keep: true });
    localStorage.setItem(key, future);
    expect(readPresentationRun('scenario-1', RUN_ID)).toEqual({ status: 'refused-version' });
    expect(localStorage.getItem(key)).toBe(future);

    localStorage.clear();
    const created = await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: CREATED });
    if (created.status !== 'created') throw new Error(created.status);
    expect(created.log.v).toBe(PRESENTATION_EVENT_LOG_VERSION);
    expect(
      inspectSerializedPresentationRun(JSON.stringify({ ...created.log, extra: true }))
    ).toEqual({
      status: 'corrupt',
    });
  });

  it('rejects unsafe run revisions in both frozen v1 and writable v3 bytes', async () => {
    const binding = await presentationRunBinding(scenario());
    const v1 = JSON.parse(frozenV1Raw(binding));
    v1.run.revision = Number.MAX_SAFE_INTEGER + 1;
    expect(inspectSerializedPresentationRun(JSON.stringify(v1))).toEqual({ status: 'corrupt' });

    const created = await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: CREATED });
    if (created.status !== 'created') throw new Error(created.status);
    const v2 = {
      ...created.log,
      run: { ...created.log.run, revision: Number.MAX_SAFE_INTEGER + 1 },
    };
    expect(inspectSerializedPresentationRun(JSON.stringify(v2))).toEqual({ status: 'corrupt' });
  });

  it('reads and lists frozen v1 bytes but refuses recorder reopen without rewriting history', async () => {
    const binding = await presentationRunBinding(scenario());
    const key = presentationRunStorageKey('scenario-1', RUN_ID);
    const raw = frozenV1Raw(binding);
    localStorage.setItem(key, raw);
    storeIndex([RUN_ID]);

    expect(readPresentationRun('scenario-1', RUN_ID, binding)).toMatchObject({
      status: 'ok',
      log: {
        format: PRESENTATION_EVENT_LOG_FORMAT_V1,
        v: PRESENTATION_EVENT_LOG_VERSION_V1,
        events: [{ type: 'scene.entered' }, { type: 'decision.shown' }],
      },
    });
    expect(listPresentationRuns('scenario-1')).toMatchObject({
      status: 'ok',
      runs: [{ status: 'ok', summary: { runId: RUN_ID, eventCount: 2 } }],
    });
    expect(await openPresentationRecorder(scenario(), RUN_ID)).toEqual({
      status: 'refused-version',
    });
    expect(localStorage.getItem(key)).toBe(raw);

    const widened = JSON.parse(raw);
    widened.events.push({
      ...widened.events[1],
      seq: 3,
      eventId: `${RUN_ID}:3`,
      type: 'slide.shown',
      data: slide(0, 0),
    });
    expect(inspectSerializedPresentationRun(JSON.stringify(widened))).toEqual({
      status: 'corrupt',
    });
  });

  it('reads frozen v2 bytes, rejects docked placement there, and writes docked placement only in v3', async () => {
    const binding = await presentationRunBinding(scenario());
    const current = await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: CREATED });
    if (current.status !== 'created') throw new Error(current.status);
    const opened = await openPresentationRecorder(scenario(), RUN_ID);
    if (opened.status !== 'ok') throw new Error(opened.status);
    const docked = projectDecisionShown(node(), [
      {
        outputId: 'out-1',
        control: 'choice',
        visible: true,
        enabled: true,
        surface: 'standard-affordances',
        placement: 'docked',
      },
    ]);
    const committed = await opened.recorder.commit({
      route: route(),
      scene: sceneEnteredData(node()),
      decision: docked,
      occurredAt: LATER,
    });
    expect(committed.status).toBe('appended');
    if (committed.status !== 'appended') throw new Error(committed.status);
    expect(committed.log).toMatchObject({
      format: PRESENTATION_EVENT_LOG_FORMAT,
      v: PRESENTATION_EVENT_LOG_VERSION,
      events: [
        { type: 'scene.entered' },
        {
          type: 'decision.shown',
          data: { outputs: [{ placement: 'docked' }] },
        },
      ],
    });

    const frozenV2 = {
      ...committed.log,
      format: PRESENTATION_EVENT_LOG_FORMAT_V2,
      v: PRESENTATION_EVENT_LOG_VERSION_V2,
      binding,
      events: committed.log.events.map((event) =>
        event.type === 'decision.shown'
          ? {
              ...event,
              data: {
                ...event.data,
                outputs: event.data.outputs.map((output) => ({
                  ...output,
                  placement: 'after-content' as const,
                })),
              },
            }
          : event
      ),
    };
    const frozenRaw = serializePresentationRun(frozenV2);
    expect(inspectSerializedPresentationRun(frozenRaw)).toMatchObject({
      status: 'ok',
      log: { format: PRESENTATION_EVENT_LOG_FORMAT_V2 },
    });

    const invalidFrozen = structuredClone(frozenV2);
    const decision = invalidFrozen.events.find((event) => event.type === 'decision.shown');
    if (!decision || decision.type !== 'decision.shown') throw new Error('missing decision event');
    (decision.data.outputs[0] as unknown as { placement: string }).placement = 'docked';
    expect(inspectSerializedPresentationRun(serializePresentationRun(invalidFrozen))).toEqual({
      status: 'corrupt',
    });
  });

  it('creates, reads, lists, refuses duplicate keys, and revision-binds', async () => {
    const created = await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: CREATED });
    if (created.status !== 'created') throw new Error(created.status);
    expect(created.log.format).toBe(PRESENTATION_EVENT_LOG_FORMAT);
    expect(created.log.binding).toEqual(await presentationRunBinding(scenario()));
    expect(readPresentationRun('scenario-1', RUN_ID).status).toBe('ok');
    expect(listPresentationRuns('scenario-1')).toMatchObject({
      status: 'ok',
      runs: [{ status: 'ok', summary: { runId: RUN_ID, eventCount: 0 } }],
    });
    expect(await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: LATER })).toEqual({
      status: 'already-exists',
      runId: RUN_ID,
    });
    expect((await openPresentationRecorder(scenario(LATER), RUN_ID)).status).toBe(
      'revision-mismatch'
    );
  });

  it('keeps the v1 index format while listing mixed v1 and v3 run bodies', async () => {
    const binding = await presentationRunBinding(scenario());
    localStorage.setItem(presentationRunStorageKey('scenario-1', RUN_ID), frozenV1Raw(binding));
    storeIndex([RUN_ID]);
    const v2Run = '22222222-2222-4222-8222-222222222222';
    const created = await createPresentationRun(scenario(), { runId: v2Run, timestamp: LATER });
    if (created.status !== 'created') throw new Error(created.status);

    expect(JSON.parse(localStorage.getItem(presentationRunIndexStorageKey('scenario-1'))!)).toEqual(
      {
        format: 'cynario-presentation-events-index/1',
        scenarioId: 'scenario-1',
        runIds: [RUN_ID, v2Run],
      }
    );
    expect(listPresentationRuns('scenario-1')).toMatchObject({
      status: 'ok',
      runs: [
        { status: 'ok', summary: { runId: RUN_ID, eventCount: 2 } },
        { status: 'ok', summary: { runId: v2Run, eventCount: 0 } },
      ],
    });
  });

  it('requires canonical UUIDv4 run ids and preserves corrupt indexes', async () => {
    expect(
      (await createPresentationRun(scenario(), { runId: 'not-a-uuid', timestamp: CREATED })).status
    ).toBe('write-failed');
    const key = presentationRunIndexStorageKey('scenario-1');
    localStorage.setItem(key, '{bad');
    expect(
      (await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: CREATED })).status
    ).toBe('index-corrupt');
    expect(localStorage.getItem(key)).toBe('{bad');
  });

  it('prefix-clears orphan runs despite a corrupt index', async () => {
    await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: CREATED });
    const orphan = '33333333-3333-4333-8333-333333333333';
    const copy = stored();
    localStorage.setItem(
      presentationRunStorageKey('scenario-1', orphan),
      serializePresentationRun({ ...copy, run: { ...copy.run, id: orphan } })
    );
    localStorage.setItem(presentationRunIndexStorageKey('scenario-1'), '{bad');
    localStorage.setItem(presentationRunStorageKey('other', RUN_ID), 'keep');
    expect(clearPresentationRuns('scenario-1')).toBe(2);
    expect(localStorage.getItem(presentationRunStorageKey('other', RUN_ID))).toBe('keep');
  });

  it('preserves an indexed run when index persistence fails during explicit clear', async () => {
    await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: CREATED });
    const runKey = presentationRunStorageKey('scenario-1', RUN_ID);
    const indexKey = presentationRunIndexStorageKey('scenario-1');
    const beforeRun = localStorage.getItem(runKey);
    const beforeIndex = localStorage.getItem(indexKey);

    expect(clearPresentationRun('scenario-1', RUN_ID, { write: () => false })).toEqual({
      status: 'write-failed',
    });
    expect(localStorage.getItem(runKey)).toBe(beforeRun);
    expect(localStorage.getItem(indexKey)).toBe(beforeIndex);

    expect(clearPresentationRun('scenario-1', RUN_ID)).toEqual({ status: 'cleared' });
    expect(localStorage.getItem(runKey)).toBeNull();
    expect(listPresentationRuns('scenario-1')).toEqual({ status: 'ok', runs: [] });
    expect(clearPresentationRun('scenario-1', RUN_ID)).toEqual({ status: 'none' });
  });
});

describe('occurrence contract', () => {
  it('hashes the full route, persists derived identities, and omits raw route data', async () => {
    const active = await recorder();
    const result = await active.commit(commit());
    if (result.status !== 'appended') throw new Error(result.status);
    expect(result.appended).toBe(2);
    expect(result.log.events).toEqual([
      expect.objectContaining({
        seq: 1,
        eventId: `${RUN_ID}:1`,
        occurrence: 1,
        occurrenceId: `${RUN_ID}:occurrence:1`,
        occurrenceKey: expect.stringMatching(/^sha256-[0-9a-f]{64}$/),
        type: 'scene.entered',
      }),
      expect.objectContaining({
        seq: 2,
        eventId: `${RUN_ID}:2`,
        occurrence: 1,
        occurrenceId: `${RUN_ID}:occurrence:1`,
        type: 'decision.shown',
      }),
    ]);
    const raw = localStorage.getItem(presentationRunStorageKey('scenario-1', RUN_ID))!;
    expect(raw).not.toContain('playSeed');
    expect(raw).not.toContain('startNodeId');
    expect(raw).not.toContain('"route"');
  });

  it('distinguishes route choices, adjacent-dedupes, and supports force/restart', async () => {
    const active = await recorder();
    const first = await active.commit(commit(route(null)));
    if (first.status !== 'appended') throw new Error(first.status);
    expect((await active.commit(commit(route(null)))).status).toBe('deduped');
    const chosen = await active.commit(commit(route('out-1')));
    if (chosen.status !== 'appended') throw new Error(chosen.status);
    const chosenKey = chosen.log.events.at(-1)!.occurrenceKey;
    expect(chosenKey).not.toBe(first.log.events[0].occurrenceKey);
    active.forceNextOccurrence();
    const forced = await active.commit(commit(route('out-1')));
    if (forced.status !== 'appended') throw new Error(forced.status);
    expect(forced.log.events.at(-1)!.occurrenceKey).toBe(chosenKey);
    active.restart();
    const restarted = await active.commit(commit(route('out-1')));
    if (restarted.status !== 'appended') throw new Error(restarted.status);
    expect(restarted.log.events.at(-1)!.occurrenceKey).toBe(chosenKey);
  });

  it('accepts canonical timestamps even when the client clock moves backward', async () => {
    const active = await recorder();
    expect((await active.commit(commit(route(), EARLIER))).status).toBe('appended');
    expect(readPresentationRun('scenario-1', RUN_ID).status).toBe('ok');
  });

  it('cancels an occurrence without writing when its render is no longer current', async () => {
    const active = await recorder();
    const controller = new AbortController();
    controller.abort();
    expect(await active.commit({ ...commit(), signal: controller.signal })).toEqual({
      status: 'cancelled',
    });
    expect(stored().events).toEqual([]);
  });

  it('atomically rejects invalid Decision groups and refuses concurrent revisions', async () => {
    await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: CREATED });
    const a = await openPresentationRecorder(scenario(), RUN_ID);
    const b = await openPresentationRecorder(scenario(), RUN_ID);
    if (a.status !== 'ok' || b.status !== 'ok') throw new Error('open');
    const invalid = commit();
    invalid.decision = { ...invalid.decision!, sceneId: 'wrong' };
    expect((await a.recorder.commit(invalid)).status).toBe('corrupt');
    expect(stored().events).toEqual([]);
    const invalidPlacement = commit();
    invalidPlacement.decision!.outputs[0] = {
      ...invalidPlacement.decision!.outputs[0],
      placement: 'after-content',
    };
    expect((await a.recorder.commit(invalidPlacement)).status).toBe('corrupt');
    expect(stored().events).toEqual([]);
    expect((await a.recorder.commit(commit())).status).toBe('appended');
    expect((await b.recorder.commit(commit())).status).toBe('log-revision-mismatch');
  });

  it('allows the last safe revision, preserves CAS, and refuses writes once it cannot advance', async () => {
    const created = await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: CREATED });
    if (created.status !== 'created') throw new Error(created.status);
    const key = presentationRunStorageKey('scenario-1', RUN_ID);
    localStorage.setItem(
      key,
      serializePresentationRun({
        ...created.log,
        run: { ...created.log.run, revision: Number.MAX_SAFE_INTEGER - 1 },
      })
    );
    const a = await openPresentationRecorder(scenario(), RUN_ID);
    const b = await openPresentationRecorder(scenario(), RUN_ID);
    if (a.status !== 'ok' || b.status !== 'ok') throw new Error('open');

    expect((await a.recorder.commit(commit())).status).toBe('appended');
    expect(stored().run.revision).toBe(Number.MAX_SAFE_INTEGER);
    expect((await b.recorder.commit(commit())).status).toBe('log-revision-mismatch');

    const before = localStorage.getItem(key);
    expect((await a.recorder.commit(commit(route('out-1')))).status).toBe('log-revision-mismatch');
    expect(localStorage.getItem(key)).toBe(before);
  });
});

describe('v2 Slides occurrence grammar', () => {
  it('serializes the exact writable v2 slide schema and initial atomic pair', async () => {
    const active = await recorder();
    const result = await active.commit(slidesOccurrence());
    if (result.status !== 'appended') throw new Error(result.status);

    expect(result.appended).toBe(2);
    expect(result.log).toMatchObject({
      format: PRESENTATION_EVENT_LOG_FORMAT,
      v: PRESENTATION_EVENT_LOG_VERSION,
      run: { revision: 1 },
    });
    expect(result.log.events).toEqual([
      expect.objectContaining({
        seq: 1,
        occurrence: 1,
        type: 'scene.entered',
        data: { sceneId: 'slides', sceneMode: 'slides' },
      }),
      expect.objectContaining({
        seq: 2,
        occurrence: 1,
        type: 'slide.shown',
        data: {
          sceneId: 'slides',
          sceneMode: 'slides',
          position: { horizontal: 0, vertical: 0 },
        },
      }),
    ]);
    expect(result.log.events[1]).toMatchObject({
      occurrenceId: result.log.events[0].occurrenceId,
      occurrenceKey: result.log.events[0].occurrenceKey,
      occurredAt: result.log.events[0].occurredAt,
    });
    expect(inspectSerializedPresentationRun(serializePresentationRun(result.log))).toEqual({
      status: 'ok',
      log: result.log,
    });
    const duplicate = JSON.parse(serializePresentationRun(result.log)) as PresentationEventLogV3;
    const shown = duplicate.events[1];
    if (shown.type !== 'slide.shown') throw new Error('missing initial slide');
    duplicate.events.push({
      ...shown,
      seq: 3,
      eventId: `${RUN_ID}:3`,
      occurredAt: '2026-08-28T10:03:00.000Z',
    });
    expect(inspectSerializedPresentationRun(serializePresentationRun(duplicate))).toEqual({
      status: 'corrupt',
    });
  });

  it('rejects a Slides occurrence that omits the initial slide without changing stored bytes', async () => {
    const active = await recorder();
    const key = presentationRunStorageKey('scenario-1', RUN_ID);
    const before = localStorage.getItem(key);
    const omitted = slidesOccurrence();
    delete omitted.slide;

    expect((await active.commit(omitted)).status).toBe('corrupt');
    expect(localStorage.getItem(key)).toBe(before);

    const appended = await active.commit(slidesOccurrence());
    if (appended.status !== 'appended') throw new Error(appended.status);
    const missingShown = {
      ...appended.log,
      events: appended.log.events.filter((event) => event.type !== 'slide.shown'),
    };
    expect(inspectSerializedPresentationRun(JSON.stringify(missingShown))).toEqual({
      status: 'corrupt',
    });
  });

  it('appends only slide.shown in-Scene, dedupes identical adjacent settlement, and records A to B to A', async () => {
    const active = await recorder();
    expect((await active.commit(slidesOccurrence())).status).toBe('appended');
    expect(
      (await active.commitSlide({ route: route(null, 'slides'), slide: slide(0, 0) })).status
    ).toBe('deduped');
    expect(
      (
        await active.commitSlide({
          route: route(null, 'slides'),
          slide: slide(0, 1),
          occurredAt: '2026-08-28T10:03:00.000Z',
        })
      ).status
    ).toBe('appended');
    expect(
      (await active.commitSlide({ route: route(null, 'slides'), slide: slide(0, 1) })).status
    ).toBe('deduped');
    const returned = await active.commitSlide({
      route: route(null, 'slides'),
      slide: slide(0, 0),
      occurredAt: '2026-08-28T10:04:00.000Z',
    });
    if (returned.status !== 'appended') throw new Error(returned.status);

    expect(returned.appended).toBe(1);
    expect(returned.log.events.map((event) => event.type)).toEqual([
      'scene.entered',
      'slide.shown',
      'slide.shown',
      'slide.shown',
    ]);
    expect(
      returned.log.events
        .filter((event) => event.type === 'slide.shown')
        .map((event) => event.data.position)
    ).toEqual([
      { horizontal: 0, vertical: 0 },
      { horizontal: 0, vertical: 1 },
      { horizontal: 0, vertical: 0 },
    ]);
    expect(new Set(returned.log.events.map((event) => event.occurrence))).toEqual(new Set([1]));
  });

  it('creates new occurrences for gameplay Back re-entry and forced Restart', async () => {
    const active = await recorder();
    const initial = await active.commit(slidesOccurrence());
    if (initial.status !== 'appended') throw new Error(initial.status);
    const nextRoute: PresentationRouteIdentity = {
      playCreatedAt: CREATED,
      playSeed: 42,
      startNodeId: 'slides',
      route: [
        { nodeId: 'slides', choice: 'continue' },
        { nodeId: 'decision', choice: null },
      ],
    };
    expect((await active.commit(commit(nextRoute))).status).toBe('appended');
    const backed = await active.commit(slidesOccurrence());
    if (backed.status !== 'appended') throw new Error(backed.status);
    expect(backed.log.events.slice(-2).map((event) => event.type)).toEqual([
      'scene.entered',
      'slide.shown',
    ]);
    expect(backed.log.events.at(-1)).toMatchObject({
      occurrence: 3,
      data: { position: { horizontal: 0, vertical: 0 } },
    });

    active.restart();
    const restarted = await active.commit(slidesOccurrence());
    if (restarted.status !== 'appended') throw new Error(restarted.status);
    expect(restarted.log.events.at(-1)).toMatchObject({
      occurrence: 4,
      data: { position: { horizontal: 0, vertical: 0 } },
    });
  });

  it('rejects widened slide data and nonzero initial positions without persisting private fields', async () => {
    const active = await recorder();
    const widened = slidesOccurrence();
    widened.slide = {
      ...slide(0, 0),
      content: 'SECRET CONTENT',
      notes: 'SECRET NOTES',
      variables: { private: true },
      payload: 'SECRET PAYLOAD',
    } as never;
    expect((await active.commit(widened)).status).toBe('corrupt');
    expect(stored().events).toEqual([]);

    expect(
      (
        await active.commit({
          ...slidesOccurrence(),
          slide: slide(0, 1),
        })
      ).status
    ).toBe('corrupt');
    expect(stored().events).toEqual([]);

    expect((await active.commit(slidesOccurrence())).status).toBe('appended');
    expect((await active.commit(widened)).status).toBe('corrupt');
    expect(stored().events).toHaveLength(2);
    expect(
      (
        await active.commitSlide({
          route: route(null, 'slides'),
          slide: {
            ...slide(1, 0),
            fragments: 2,
            media: 'SECRET MEDIA',
            captures: ['SECRET CAPTURE'],
            rolls: [6],
            playLog: { secret: true },
            presenterNotes: 'SECRET PRESENTER',
            perspective: 'SECRET PERSPECTIVE',
            aiGuidance: 'SECRET AI',
            supportDocuments: ['SECRET SUPPORT'],
          } as never,
        })
      ).status
    ).toBe('corrupt');
    const raw = localStorage.getItem(presentationRunStorageKey('scenario-1', RUN_ID))!;
    for (const forbidden of [
      'SECRET',
      '"content"',
      '"notes"',
      '"variables"',
      '"payload"',
      '"fragments"',
      '"media"',
      '"captures"',
      '"rolls"',
      '"playLog"',
      '"presenterNotes"',
      '"perspective"',
      '"aiGuidance"',
      '"supportDocuments"',
    ]) {
      expect(raw).not.toContain(forbidden);
    }
  });

  it('preserves CAS, cancellation, caps, and incomplete latching for in-Scene slide appends', async () => {
    await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: CREATED });
    const a = await openPresentationRecorder(scenario(), RUN_ID, { limits: { maxEvents: 2 } });
    const b = await openPresentationRecorder(scenario(), RUN_ID);
    if (a.status !== 'ok' || b.status !== 'ok') throw new Error('open');
    expect((await a.recorder.commit(slidesOccurrence())).status).toBe('appended');
    expect(
      (
        await b.recorder.commitSlide({
          route: route(null, 'slides'),
          slide: slide(0, 1),
        })
      ).status
    ).toBe('log-revision-mismatch');

    const controller = new AbortController();
    controller.abort();
    expect(
      await a.recorder.commitSlide({
        route: route(null, 'slides'),
        slide: slide(0, 1),
        signal: controller.signal,
      })
    ).toEqual({ status: 'cancelled' });
    expect(a.recorder.snapshot().events).toHaveLength(2);

    expect(
      await a.recorder.commitSlide({ route: route(null, 'slides'), slide: slide(0, 1) })
    ).toMatchObject({ status: 'incomplete', reason: 'event-cap', markerPersisted: true });
    expect(
      await a.recorder.commitSlide({ route: route(null, 'slides'), slide: slide(0, 1) })
    ).toMatchObject({ status: 'incomplete', reason: 'event-cap' });
  });
});

describe('caps and incomplete latching', () => {
  it.each([
    ['zero event limit', { maxEvents: 0 }],
    ['fractional event limit', { maxEvents: 1.5 }],
    ['negative byte limit', { maxBytes: -1 }],
    ['infinite byte limit', { maxBytes: Number.POSITIVE_INFINITY }],
    ['NaN byte limit', { maxBytes: Number.NaN }],
  ])('rejects an invalid %s', async (_label, limits) => {
    await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: CREATED });
    expect(await openPresentationRecorder(scenario(), RUN_ID, { limits })).toEqual({
      status: 'invalid-options',
    });
  });

  it('clamps recorder overrides to the hard persisted-format limits', async () => {
    await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: CREATED });
    const opened = await openPresentationRecorder(scenario(), RUN_ID, {
      limits: {
        maxBytes: PRESENTATION_EVENT_MAX_BYTES + 100_000,
        maxEvents: PRESENTATION_EVENT_MAX_EVENTS + 100,
      },
    });
    if (opened.status !== 'ok') throw new Error(opened.status);
    const oversized = commit();
    oversized.decision!.outputs = Array.from({ length: 500 }, (_, index) => ({
      outputId: `${index.toString().padStart(3, '0')}${'x'.repeat(1_021)}`,
      control: 'choice' as const,
      enabled: true,
      surface: 'scene-content' as const,
      placement: 'inline' as const,
    }));

    expect(await opened.recorder.commit(oversized)).toMatchObject({
      status: 'incomplete',
      reason: 'size-cap',
      markerPersisted: true,
    });
    expect(readPresentationRun('scenario-1', RUN_ID).status).toBe('ok');
  });

  it('latches event and size caps with approved reasons', async () => {
    const eventCapped = await recorder({ limits: { maxEvents: 1 } });
    const event = await eventCapped.commit(commit());
    expect(event).toMatchObject({
      status: 'incomplete',
      reason: 'event-cap',
      markerPersisted: true,
    });
    localStorage.clear();
    const created = await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: CREATED });
    if (created.status !== 'created') throw new Error(created.status);
    const reserve = new TextEncoder().encode(
      serializePresentationRun({
        ...created.log,
        incomplete: { reason: 'quota-or-storage', at: LATER, markerPersisted: true },
      })
    ).byteLength;
    const opened = await openPresentationRecorder(scenario(), RUN_ID, {
      limits: { maxBytes: reserve },
    });
    if (opened.status !== 'ok') throw new Error(opened.status);
    expect(await opened.recorder.commit(commit())).toMatchObject({
      status: 'incomplete',
      reason: 'size-cap',
      markerPersisted: true,
    });
  });

  it('refuses incomplete-marker latching when the revision cannot advance', async () => {
    const created = await createPresentationRun(scenario(), { runId: RUN_ID, timestamp: CREATED });
    if (created.status !== 'created') throw new Error(created.status);
    const key = presentationRunStorageKey('scenario-1', RUN_ID);
    const before = serializePresentationRun({
      ...created.log,
      run: { ...created.log.run, revision: Number.MAX_SAFE_INTEGER },
    });
    localStorage.setItem(key, before);
    const opened = await openPresentationRecorder(scenario(), RUN_ID, { limits: { maxEvents: 1 } });
    if (opened.status !== 'ok') throw new Error(opened.status);

    expect((await opened.recorder.commit(commit())).status).toBe('log-revision-mismatch');
    expect(localStorage.getItem(key)).toBe(before);
    expect(opened.recorder.snapshot()).toMatchObject({
      run: { revision: Number.MAX_SAFE_INTEGER },
      events: [],
      incomplete: null,
    });
  });

  it('latches quota/storage failure in memory when the marker cannot persist', async () => {
    const active = await recorder({ write: () => false });
    const failed = await active.commit(commit());
    expect(failed).toMatchObject({
      status: 'incomplete',
      reason: 'quota-or-storage',
      markerPersisted: false,
      log: { events: [], incomplete: { markerPersisted: false } },
    });
    expect(await active.commit(commit())).toMatchObject({
      status: 'incomplete',
      reason: 'quota-or-storage',
      markerPersisted: false,
    });
    expect(stored().incomplete).toBeNull();
  });
});

describe('privacy-minimized PlayLog projection', () => {
  it('reads the complete route including choices without reading payloads', () => {
    let payloadRead = false;
    const first = { nodeId: 'decision', choice: 'out-1' } as PlayLog['steps'][number];
    Object.defineProperty(first, 'payload', {
      get() {
        payloadRead = true;
        throw new Error('payload read');
      },
    });
    const log = {
      created: CREATED,
      seed: 42,
      startNodeId: 'decision',
      steps: [first, { nodeId: 'slides' }],
    } as Pick<PlayLog, 'created' | 'seed' | 'startNodeId' | 'steps'>;
    expect(presentationRouteIdentityFromPlayLog(log)).toEqual({
      playCreatedAt: CREATED,
      playSeed: 42,
      startNodeId: 'decision',
      route: [
        { nodeId: 'decision', choice: 'out-1' },
        { nodeId: 'slides', choice: null },
      ],
    });
    expect(payloadRead).toBe(false);
  });

  it('persists no labels, prose, facilitation, payloads, or raw route projection', async () => {
    const active = await recorder();
    await active.commit(commit());
    const raw = localStorage.getItem(presentationRunStorageKey('scenario-1', RUN_ID))!;
    expect(raw).toContain('out-1');
    for (const forbidden of [
      'SECRET',
      'presenterNotes',
      'payload',
      'playSeed',
      'startNodeId',
      '"route"',
      '"label"',
      '"content"',
    ])
      expect(raw).not.toContain(forbidden);
  });
});
