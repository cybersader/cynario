import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@/types/scenario';
import { recordChoice, startSession, undo, type PlayLog } from '@/lib/runtime/playLog';
import * as eventLogModule from './presentationEventLog';
import {
  PRESENTATION_EVENT_LOG_FORMAT,
  PRESENTATION_EVENT_LOG_FORMAT_V1,
  PRESENTATION_EVENT_LOG_VERSION_V1,
  listPresentationRuns,
  presentationRunIndexStorageKey,
  presentationRunStorageKey,
  readPresentationRun,
  serializePresentationRun,
  type PresentationEventLogV1,
} from './presentationEventLog';
import {
  PRESENTATION_MODE_STATE_FORMAT,
  presentationModeStateStorageKey,
  serializePresentationModeState,
} from './presenterModeState';
import {
  FACILITATED_PLAY_FORMAT,
  FACILITATED_PLAY_MAX_BYTES,
  PRESENTATION_CURRENT_FORMAT,
  PRESENTATION_TIMER_FORMAT,
  clearPresenterSessionSidecars,
  createFacilitatedPresentationRun,
  facilitatedPlayStorageKey,
  inspectSerializedFacilitatedPlay,
  inspectSerializedPresentationCurrentRun,
  inspectSerializedPresentationTimer,
  openFacilitatedRunPersistence,
  openUsablePresentationRun,
  openPresentationTimer,
  presentationCurrentRunStorageKey,
  presentationTimerElapsedMs,
  presentationTimerStorageKey,
  readFacilitatedPlay,
  readPresentationCurrentRun,
  readPresentationTimer,
  resolveUsablePresentationRun,
} from './presenterSession';

const CREATED = '2026-08-28T10:00:00.000Z';
const LATER = '2026-08-28T10:01:00.000Z';
const RUN_ID = '11111111-1111-4111-8111-111111111111';

function scenario(): Scenario {
  return {
    id: 'scenario-presenter-contract',
    version: '3.0',
    startNodeId: 'start',
    meta: { title: 'Facilitated exercise', created: CREATED, modified: CREATED },
    nodes: [
      {
        id: 'start',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Start',
          content: '',
          outputs: [{ id: 'continue', type: 'button', label: 'Continue' }],
        },
      },
      {
        id: 'end',
        type: 'node',
        position: { x: 100, y: 0 },
        data: { title: 'End', content: '', outputs: [] },
      },
    ],
    edges: [{ id: 'edge', source: 'start', target: 'end', sourceHandle: 'continue' }],
  };
}

function storedSources() {
  return Object.fromEntries(
    Object.keys(localStorage)
      .sort()
      .map((key) => [key, localStorage.getItem(key)])
  );
}

async function withoutWrites<T>(operation: () => Promise<T>): Promise<T> {
  const before = storedSources();
  const set = vi.spyOn(Storage.prototype, 'setItem');
  const remove = vi.spyOn(Storage.prototype, 'removeItem');
  const clear = vi.spyOn(Storage.prototype, 'clear');
  try {
    const result = await operation();
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(storedSources()).toEqual(before);
    return result;
  } finally {
    set.mockRestore();
    remove.mockRestore();
    clear.mockRestore();
  }
}

async function settleSaved(value: Scenario, log: PlayLog) {
  const opened = await eventLogModule.openPresentationRecorder(value, RUN_ID, {
    requireCurrentOwnership: true,
  });
  if (opened.status !== 'ok') throw new Error(opened.status);
  const route = eventLogModule.presentationRouteIdentityFromPlayLog(log);
  const node = value.nodes.find((entry) => entry.id === log.steps.at(-1)!.nodeId)!;
  if (!route) throw new Error('synthetic route');
  const modeKey = presentationModeStateStorageKey(value.id, RUN_ID);
  const mode = JSON.parse(localStorage.getItem(modeKey)!);
  const state =
    node.data.sceneMode === 'slides'
      ? { mode: 'slides' as const, sceneId: node.id, position: { horizontal: 0, vertical: 0 } }
      : null;
  if (JSON.stringify(mode.state) !== JSON.stringify(state)) mode.revision += 1;
  mode.state = state;
  localStorage.setItem(modeKey, serializePresentationModeState(mode));
  const result = await opened.recorder.commit({
    route,
    scene: eventLogModule.sceneEnteredData(node),
    ...(state
      ? { slide: { sceneId: node.id, sceneMode: 'slides' as const, position: state.position } }
      : {}),
  });
  expect(['appended', 'deduped']).toContain(result.status);
  return opened.recorder;
}

async function settledFixture(value = scenario()) {
  const created = await createFacilitatedPresentationRun(value, {
    runId: RUN_ID,
    timestamp: CREATED,
  });
  if (created.status !== 'created') throw new Error(created.status);
  const opened = openFacilitatedRunPersistence(value, created.binding, RUN_ID);
  if (opened.status !== 'ok') throw new Error(opened.status);
  const session = startSession(value, { seed: 42 });
  expect(opened.persistence.save(session.log)).toBe(true);
  const recorder = await settleSaved(value, session.log);
  return { value, session, persistence: opened.persistence, recorder };
}

beforeEach(() => localStorage.clear());

describe('nonwriting latest-occurrence admission', () => {
  it.each([
    ['resolve', 'same'],
    ['resolve', 'different'],
    ['open', 'same'],
    ['open', 'different'],
  ] as const)(
    'binds %s to pinned A across coherent B with %s revisions and restoration',
    async (operation, revisions) => {
      const fixture = await settledFixture();
      const value = fixture.value;
      const expectedA = await withoutWrites(() => resolveUsablePresentationRun(value));
      if (expectedA.status !== 'usable') throw new Error('synthetic A must be usable');
      const control = await withoutWrites(() => openUsablePresentationRun(value));
      if (control.status !== 'ok') throw new Error('synthetic A must open');
      expect(control.run).toEqual(expectedA);
      expect(control.recorder.snapshot()).toEqual(expectedA.eventLog);
      expect(control.persistence.snapshot()).toEqual({
        status: 'durable',
        revision: expectedA.facilitatedPlay.revision,
        reason: null,
      });
      expect(control.persistence.read(value.id)).toEqual({
        status: 'ok',
        log: expectedA.facilitatedPlay.playLog,
      });
      const a = storedSources();
      const advanced = recordChoice(value, fixture.session, { id: 'continue' });
      expect(fixture.persistence.save(advanced.log)).toBe(true);
      await settleSaved(value, advanced.log);
      const b = storedSources();
      const playKey = facilitatedPlayStorageKey(value.id, RUN_ID);
      const eventKey = presentationRunStorageKey(value.id, RUN_ID);
      const modeKey = presentationModeStateStorageKey(value.id, RUN_ID);
      const playA = JSON.parse(a[playKey]!);
      const playB = JSON.parse(b[playKey]!);
      const eventA = JSON.parse(a[eventKey]!);
      const eventB = JSON.parse(b[eventKey]!);
      if (revisions === 'same') {
        playB.revision = playA.revision;
        eventB.run.revision = eventA.run.revision;
        b[playKey] = JSON.stringify(playB);
        b[eventKey] = serializePresentationRun(eventB);
      }
      expect(playB.revision === playA.revision).toBe(revisions === 'same');
      expect(eventB.run.revision === eventA.run.revision).toBe(revisions === 'same');
      expect(playB.playLog.steps).not.toEqual(playA.playLog.steps);
      expect(eventB.events).not.toEqual(eventA.events);
      expect(eventB.events.slice(0, eventA.events.length)).toEqual(eventA.events);
      expect(b[playKey]).not.toBe(a[playKey]);
      expect(b[eventKey]).not.toBe(a[eventKey]);
      const nativeSet = Storage.prototype.setItem;
      const nativeRemove = Storage.prototype.removeItem;
      const nativeGet = Storage.prototype.getItem;
      const install = (sources: ReturnType<typeof storedSources>) => {
        for (const key of Object.keys(localStorage)) {
          if (!Object.hasOwn(sources, key)) nativeRemove.call(localStorage, key);
        }
        for (const [key, raw] of Object.entries(sources)) {
          if (raw === null) nativeRemove.call(localStorage, key);
          else nativeSet.call(localStorage, key, raw);
        }
      };
      install(b);
      const coherentB = await withoutWrites(() => resolveUsablePresentationRun(value));
      expect(coherentB).toMatchObject({ status: 'usable', completed: true });
      install(a);
      const set = vi.spyOn(Storage.prototype, 'setItem');
      const remove = vi.spyOn(Storage.prototype, 'removeItem');
      const clear = vi.spyOn(Storage.prototype, 'clear');
      const restoreHooks: Array<() => void> = [];
      let injected = 0;
      let restored = 0;
      try {
        if (operation === 'resolve') {
          let modeReads = 0;
          const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
            this: Storage,
            key: string
          ) {
            const raw = nativeGet.call(this, key);
            // The last read of the post-binding freshness pass still returns A;
            // the old independent validation reads would then consume coherent B.
            if (this === localStorage && key === modeKey && ++modeReads === 2) {
              install(b);
              injected += 1;
            }
            return raw;
          });
          restoreHooks.push(() => get.mockRestore());
          const nativeHash = eventLogModule.presentationOccurrenceKeyForRoute;
          const hash = vi
            .spyOn(eventLogModule, 'presentationOccurrenceKeyForRoute')
            .mockImplementationOnce(async (route) => {
              expect(injected).toBe(1);
              install(a);
              restored += 1;
              return nativeHash(route);
            });
          restoreHooks.push(() => hash.mockRestore());
          const result = await resolveUsablePresentationRun(value);
          expect(result).toEqual(expectedA);
          expect(hash).toHaveBeenCalledTimes(1);
        } else {
          const nativeOpen = eventLogModule.openPresentationRecorder;
          const open = vi
            .spyOn(eventLogModule, 'openPresentationRecorder')
            .mockImplementationOnce(async (...args) => {
              install(b);
              injected += 1;
              const opened = await nativeOpen(...args);
              if (opened.status !== 'ok') throw new Error('synthetic B recorder must open');
              expect(opened.recorder.snapshot()).toEqual(eventB);
              expect(opened.recorder.snapshot()).not.toEqual(expectedA.eventLog);
              install(a);
              restored += 1;
              return opened;
            });
          restoreHooks.push(() => open.mockRestore());
          expect(await openUsablePresentationRun(value)).toEqual({
            status: 'unavailable',
            binding: expectedA.binding,
            runId: RUN_ID,
            reason: 'event-corrupt',
          });
          expect(open).toHaveBeenCalledTimes(1);
        }
        expect(injected).toBe(1);
        expect(restored).toBe(1);
        expect(storedSources()).toEqual(a);
        expect(JSON.parse(localStorage.getItem(eventKey)!).events).toEqual(eventA.events);
        expect(set).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
        expect(clear).not.toHaveBeenCalled();
      } finally {
        for (const restore of restoreHooks) restore();
        set.mockRestore();
        remove.mockRestore();
        clear.mockRestore();
      }
    }
  );

  it.each(['saved', 'cleared'] as const)(
    'refuses %s partial initialization rather than treating it as pristine',
    async (kind) => {
      const value = scenario();
      const created = await createFacilitatedPresentationRun(value, {
        runId: RUN_ID,
        timestamp: CREATED,
      });
      if (created.status !== 'created') throw new Error(created.status);
      const opened = openFacilitatedRunPersistence(value, created.binding, RUN_ID);
      if (opened.status !== 'ok') throw new Error(opened.status);
      expect(await withoutWrites(() => resolveUsablePresentationRun(value))).toMatchObject({
        status: 'usable',
      });
      if (kind === 'saved')
        expect(opened.persistence.save(startSession(value, { seed: 42 }).log)).toBe(true);
      else opened.persistence.clear(value.id);
      expect(await withoutWrites(() => resolveUsablePresentationRun(value))).toMatchObject({
        status: 'unavailable',
        reason: 'event-corrupt',
      });
    }
  );

  it('accepts settled Back, repeated routes and revisits without rewriting earlier occurrences', async () => {
    const value = scenario();
    value.nodes[1]!.data.outputs = [{ id: 'return', type: 'button', label: 'Return' }];
    value.edges.push({ id: 'return-edge', source: 'end', target: 'start', sourceHandle: 'return' });
    const fixture = await settledFixture(value);
    let session = recordChoice(value, fixture.session, { id: 'continue' });
    expect(fixture.persistence.save(session.log)).toBe(true);
    await settleSaved(value, session.log);
    const prefix = readPresentationRun(value.id, RUN_ID);
    if (prefix.status !== 'ok') throw new Error(prefix.status);
    session = undo(value, session);
    expect(fixture.persistence.save(session.log)).toBe(true);
    await settleSaved(value, session.log);
    expect(await withoutWrites(() => resolveUsablePresentationRun(value))).toMatchObject({
      status: 'usable',
    });
    session = recordChoice(value, session, { id: 'continue' });
    expect(fixture.persistence.save(session.log)).toBe(true);
    await settleSaved(value, session.log);
    expect(await withoutWrites(() => resolveUsablePresentationRun(value))).toMatchObject({
      status: 'usable',
    });
    session = recordChoice(value, session, { id: 'return' });
    expect(fixture.persistence.save(session.log)).toBe(true);
    await settleSaved(value, session.log);
    expect(await withoutWrites(() => openUsablePresentationRun(value))).toMatchObject({
      status: 'ok',
    });
    const events = readPresentationRun(value.id, RUN_ID);
    if (events.status !== 'ok') throw new Error(events.status);
    expect(events.log.events.slice(0, prefix.log.events.length)).toEqual(prefix.log.events);
    expect(events.log.events[0]!.occurrenceKey).toBe(events.log.events[2]!.occurrenceKey);
    expect(events.log.events[1]!.occurrenceKey).toBe(events.log.events[3]!.occurrenceKey);
    expect(events.log.events[0]!.occurrenceId).not.toBe(events.log.events[2]!.occurrenceId);
    expect(events.log.events.at(-1)!.occurrenceKey).not.toBe(events.log.events[0]!.occurrenceKey);
  });

  it('rejects the same Scene with a different complete saved route', async () => {
    const value = scenario();
    value.edges[0]!.target = 'start';
    const fixture = await settledFixture(value);
    const advanced = recordChoice(value, fixture.session, { id: 'continue' });
    expect(advanced.nodeId).toBe('start');
    expect(fixture.persistence.save(advanced.log)).toBe(true);
    expect(await withoutWrites(() => resolveUsablePresentationRun(value))).toMatchObject({
      status: 'unavailable',
      reason: 'event-corrupt',
    });
  });

  it.each(['play-ahead', 'events-ahead'] as const)(
    'refuses %s without deleting the surviving checkpoint or ending',
    async (direction) => {
      const fixture = await settledFixture();
      const advanced = recordChoice(fixture.value, fixture.session, { id: 'continue' });
      if (direction === 'play-ahead') expect(fixture.persistence.save(advanced.log)).toBe(true);
      else await settleSaved(fixture.value, advanced.log);
      expect(await withoutWrites(() => resolveUsablePresentationRun(fixture.value))).toMatchObject({
        status: 'unavailable',
        reason: 'event-corrupt',
      });
    }
  );

  it('requires saved Slides position to match the last slide shown in the latest occurrence', async () => {
    const value = scenario();
    value.nodes[0]!.data.sceneMode = 'slides';
    value.nodes[0]!.data.content = '# First\n\n---\n\n# Second';
    const fixture = await settledFixture(value);
    expect(await withoutWrites(() => resolveUsablePresentationRun(value))).toMatchObject({
      status: 'usable',
    });
    const key = presentationModeStateStorageKey(value.id, RUN_ID);
    const mode = JSON.parse(localStorage.getItem(key)!);
    mode.revision += 1;
    mode.state.position = { horizontal: 1, vertical: 0 };
    localStorage.setItem(key, serializePresentationModeState(mode));
    expect(await withoutWrites(() => resolveUsablePresentationRun(value))).toMatchObject({
      status: 'unavailable',
      reason: 'mode-corrupt',
    });
    expect(
      (
        await fixture.recorder.commitSlide({
          route: eventLogModule.presentationRouteIdentityFromPlayLog(fixture.session.log)!,
          slide: { sceneId: 'start', sceneMode: 'slides', position: mode.state.position },
        })
      ).status
    ).toBe('appended');
    expect(await withoutWrites(() => resolveUsablePresentationRun(value))).toMatchObject({
      status: 'usable',
    });
  });

  it.each([
    'pointer',
    'play-bytes',
    'event-bytes',
    'mode-presence',
    'timer-revision',
    'scenario',
  ] as const)(
    'pins %s across asynchronous hashing without following changed sources',
    async (kind) => {
      const fixture = await settledFixture();
      const value = fixture.value;
      const nativeSet = Storage.prototype.setItem;
      const nativeRemove = Storage.prototype.removeItem;
      const set = vi.spyOn(Storage.prototype, 'setItem');
      const remove = vi.spyOn(Storage.prototype, 'removeItem');
      const clear = vi.spyOn(Storage.prototype, 'clear');
      let changedSources = storedSources();
      const mutate = () => {
        if (kind === 'scenario') value.meta.title = 'Changed during hashing';
        else if (kind === 'pointer') {
          const key = presentationCurrentRunStorageKey(value.id);
          const pointer = JSON.parse(localStorage.getItem(key)!);
          pointer.runId = '22222222-2222-4222-8222-222222222222';
          nativeSet.call(localStorage, key, JSON.stringify(pointer));
        } else if (kind === 'mode-presence') {
          nativeRemove.call(localStorage, presentationModeStateStorageKey(value.id, RUN_ID));
        } else if (kind === 'timer-revision') {
          const key = presentationTimerStorageKey(value.id, RUN_ID);
          const timer = JSON.parse(localStorage.getItem(key)!);
          timer.revision += 1;
          nativeSet.call(localStorage, key, JSON.stringify(timer));
        } else {
          const key =
            kind === 'play-bytes'
              ? facilitatedPlayStorageKey(value.id, RUN_ID)
              : presentationRunStorageKey(value.id, RUN_ID);
          nativeSet.call(localStorage, key, localStorage.getItem(key)! + ' ');
        }
        changedSources = storedSources();
      };
      const hashRoute = eventLogModule.presentationOccurrenceKeyForRoute;
      const hashBinding = eventLogModule.presentationRunBinding;
      const hook =
        kind === 'scenario'
          ? vi
              .spyOn(eventLogModule, 'presentationRunBinding')
              .mockImplementationOnce(async (snapshot) => {
                mutate();
                return hashBinding(snapshot);
              })
          : vi
              .spyOn(eventLogModule, 'presentationOccurrenceKeyForRoute')
              .mockImplementationOnce(async (route) => {
                mutate();
                return hashRoute(route);
              });
      try {
        expect(await resolveUsablePresentationRun(value)).toMatchObject({
          status: 'unavailable',
          reason: {
            pointer: 'pointer-binding-mismatch',
            'play-bytes': 'play-corrupt',
            'event-bytes': 'event-corrupt',
            'mode-presence': 'mode-corrupt',
            'timer-revision': 'timer-corrupt',
            scenario: 'pointer-binding-mismatch',
          }[kind],
        });
        expect(hook).toHaveBeenCalledTimes(1);
        expect(set).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
        expect(clear).not.toHaveBeenCalled();
        expect(storedSources()).toEqual(changedSources);
      } finally {
        hook.mockRestore();
        set.mockRestore();
        remove.mockRestore();
        clear.mockRestore();
      }
    }
  );

  it('rechecks the private source boundary after recorder opening awaits', async () => {
    const fixture = await settledFixture();
    const key = facilitatedPlayStorageKey(fixture.value.id, RUN_ID);
    const nativeSet = Storage.prototype.setItem;
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    const clear = vi.spyOn(Storage.prototype, 'clear');
    const originalOpen = eventLogModule.openPresentationRecorder;
    let changedSources = storedSources();
    const open = vi
      .spyOn(eventLogModule, 'openPresentationRecorder')
      .mockImplementationOnce(async (...args) => {
        const opened = await originalOpen(...args);
        nativeSet.call(localStorage, key, localStorage.getItem(key)! + ' ');
        changedSources = storedSources();
        return opened;
      });
    try {
      expect(await openUsablePresentationRun(fixture.value)).toMatchObject({
        status: 'unavailable',
        reason: 'play-corrupt',
      });
      expect(open).toHaveBeenCalledTimes(1);
      expect(set).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
      expect(clear).not.toHaveBeenCalled();
      expect(storedSources()).toEqual(changedSources);
    } finally {
      open.mockRestore();
      set.mockRestore();
      remove.mockRestore();
      clear.mockRestore();
    }
  });
});

describe('strict presenter sidecars', () => {
  it('uses exact keys and distinguishes corrupt from future records without mutating bytes', async () => {
    const value = scenario();
    const created = await createFacilitatedPresentationRun(value, {
      runId: RUN_ID,
      timestamp: CREATED,
    });
    expect(created.status).toBe('created');
    const pointerKey = presentationCurrentRunStorageKey(value.id);
    const playKey = facilitatedPlayStorageKey(value.id, RUN_ID);
    const timerKey = presentationTimerStorageKey(value.id, RUN_ID);
    const modeKey = presentationModeStateStorageKey(value.id, RUN_ID);

    expect(JSON.parse(localStorage.getItem(pointerKey)!).format).toBe(PRESENTATION_CURRENT_FORMAT);
    expect(JSON.parse(localStorage.getItem(playKey)!).format).toBe(FACILITATED_PLAY_FORMAT);
    expect(JSON.parse(localStorage.getItem(timerKey)!).format).toBe(PRESENTATION_TIMER_FORMAT);
    expect(JSON.parse(localStorage.getItem(modeKey)!).format).toBe(PRESENTATION_MODE_STATE_FORMAT);

    const pointer = localStorage.getItem(pointerKey)!;
    expect(
      inspectSerializedPresentationCurrentRun(JSON.stringify({ ...JSON.parse(pointer), extra: 1 }))
    ).toEqual({ status: 'corrupt' });
    const future = JSON.stringify({ format: 'cynario-presentation-current/2', v: 2 });
    localStorage.setItem(pointerKey, future);
    expect(readPresentationCurrentRun(value.id)).toEqual({ status: 'refused-version' });
    expect(localStorage.getItem(pointerKey)).toBe(future);

    expect(
      inspectSerializedFacilitatedPlay(
        JSON.stringify({ ...JSON.parse(localStorage.getItem(playKey)!), extra: true })
      )
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedPresentationTimer(
        JSON.stringify({ ...JSON.parse(localStorage.getItem(timerKey)!), accumulatedMs: -1 })
      )
    ).toEqual({ status: 'corrupt' });
  });

  it('enforces the hard UTF-8 facilitated envelope cap before parsing', () => {
    expect(inspectSerializedFacilitatedPlay('é'.repeat(FACILITATED_PLAY_MAX_BYTES))).toEqual({
      status: 'corrupt',
    });
  });
});

describe('new-run ordering and exact resolution', () => {
  it('creates event/play/timer/Mode companions in order and writes the current pointer last', async () => {
    const value = scenario();
    const writes: string[] = [];
    const result = await createFacilitatedPresentationRun(value, {
      runId: RUN_ID,
      timestamp: CREATED,
      write(key, storedValue) {
        writes.push(key);
        localStorage.setItem(key, storedValue);
        return true;
      },
    });
    if (result.status !== 'created') throw new Error(result.status);
    expect(writes).toEqual([
      presentationRunStorageKey(value.id, RUN_ID),
      presentationRunIndexStorageKey(value.id),
      facilitatedPlayStorageKey(value.id, RUN_ID),
      presentationTimerStorageKey(value.id, RUN_ID),
      presentationModeStateStorageKey(value.id, RUN_ID),
      presentationCurrentRunStorageKey(value.id),
    ]);
    expect(result.facilitatedPlay).toMatchObject({ revision: 0, playLog: null });
    expect(result.timer).toMatchObject({ revision: 0, accumulatedMs: 0, runningSince: null });
    expect(result.modeState).toMatchObject({ revision: 0, state: null });
    expect(await resolveUsablePresentationRun(value)).toMatchObject({
      status: 'usable',
      completed: false,
      pointer: { runId: RUN_ID },
      modeState: { revision: 0, state: null },
    });
  });

  it('does not mark a zero-output passthrough Scene complete while Continue remains available', async () => {
    const value = scenario();
    value.nodes[0].data.outputs = [];
    const created = await createFacilitatedPresentationRun(value, {
      runId: RUN_ID,
      timestamp: CREATED,
    });
    if (created.status !== 'created') throw new Error(created.status);
    const opened = openFacilitatedRunPersistence(value, created.binding, RUN_ID);
    if (opened.status !== 'ok') throw new Error(opened.status);
    const initial = startSession(value, { seed: 42 }).log;
    expect(opened.persistence.save(initial)).toBe(true);
    await settleSaved(value, initial);
    expect(await resolveUsablePresentationRun(value)).toMatchObject({
      status: 'usable',
      completed: false,
    });
  });

  it('retains the previous pointer and best-effort removes only a failed new partial run', async () => {
    const first = await createFacilitatedPresentationRun(scenario(), {
      runId: RUN_ID,
      timestamp: CREATED,
    });
    expect(first.status).toBe('created');
    const previousPointer = localStorage.getItem(presentationCurrentRunStorageKey(scenario().id));
    const failedRun = '22222222-2222-4222-8222-222222222222';
    const modeKey = presentationModeStateStorageKey(scenario().id, failedRun);
    const pointerKey = presentationCurrentRunStorageKey(scenario().id);

    const failed = await createFacilitatedPresentationRun(scenario(), {
      runId: failedRun,
      timestamp: LATER,
      write(key, value) {
        if (key === pointerKey) return false;
        localStorage.setItem(key, value);
        return true;
      },
    });
    expect(failed).toEqual({ status: 'write-failed' });
    expect(localStorage.getItem(presentationCurrentRunStorageKey(scenario().id))).toBe(
      previousPointer
    );
    expect(localStorage.getItem(facilitatedPlayStorageKey(scenario().id, failedRun))).toBeNull();
    expect(localStorage.getItem(presentationTimerStorageKey(scenario().id, failedRun))).toBeNull();
    expect(localStorage.getItem(modeKey)).toBeNull();
    expect(localStorage.getItem(presentationRunStorageKey(scenario().id, failedRun))).toBeNull();
    expect(readPresentationRun(scenario().id, RUN_ID).status).toBe('ok');
    expect(localStorage.getItem(facilitatedPlayStorageKey(scenario().id, RUN_ID))).not.toBeNull();
    expect(localStorage.getItem(presentationTimerStorageKey(scenario().id, RUN_ID))).not.toBeNull();
    expect(
      localStorage.getItem(presentationModeStateStorageKey(scenario().id, RUN_ID))
    ).not.toBeNull();
  });

  it('refuses missing, incomplete, and binding-mismatched companions while preserving them', async () => {
    const value = scenario();
    await createFacilitatedPresentationRun(value, { runId: RUN_ID, timestamp: CREATED });
    const timerKey = presentationTimerStorageKey(value.id, RUN_ID);
    const timerRaw = localStorage.getItem(timerKey)!;
    localStorage.removeItem(timerKey);
    expect(await resolveUsablePresentationRun(value)).toMatchObject({
      status: 'unavailable',
      reason: 'timer-missing',
    });
    localStorage.setItem(timerKey, timerRaw);

    const event = readPresentationRun(value.id, RUN_ID);
    if (event.status !== 'ok') throw new Error(event.status);
    const incomplete = serializePresentationRun({
      ...event.log,
      incomplete: { reason: 'event-cap', at: LATER, markerPersisted: true },
    });
    localStorage.setItem(presentationRunStorageKey(value.id, RUN_ID), incomplete);
    expect(await resolveUsablePresentationRun(value)).toMatchObject({
      status: 'unavailable',
      reason: 'event-incomplete',
    });
    expect(localStorage.getItem(presentationRunStorageKey(value.id, RUN_ID))).toBe(incomplete);

    localStorage.setItem(
      presentationRunStorageKey(value.id, RUN_ID),
      serializePresentationRun(event.log)
    );
    const playKey = facilitatedPlayStorageKey(value.id, RUN_ID);
    const play = JSON.parse(localStorage.getItem(playKey)!);
    play.binding.scenarioModified = LATER;
    const mismatched = JSON.stringify(play);
    localStorage.setItem(playKey, mismatched);
    expect(await resolveUsablePresentationRun(value)).toMatchObject({
      status: 'unavailable',
      reason: 'play-binding-mismatch',
    });
    expect(localStorage.getItem(playKey)).toBe(mismatched);
  });

  it('preserves a pre-Slice-4 current run without Mode state and requires Start new', async () => {
    const value = scenario();
    await createFacilitatedPresentationRun(value, { runId: RUN_ID, timestamp: CREATED });
    const key = presentationModeStateStorageKey(value.id, RUN_ID);
    localStorage.removeItem(key);

    expect(await resolveUsablePresentationRun(value)).toMatchObject({
      status: 'unavailable',
      reason: 'mode-missing',
      runId: RUN_ID,
    });
    expect(localStorage.getItem(presentationCurrentRunStorageKey(value.id))).not.toBeNull();
    expect(localStorage.getItem(facilitatedPlayStorageKey(value.id, RUN_ID))).not.toBeNull();
    expect(localStorage.getItem(presentationTimerStorageKey(value.id, RUN_ID))).not.toBeNull();
    expect(readPresentationRun(value.id, RUN_ID).status).toBe('ok');
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('Start new selects writable v2 while preserving prior v1/v2 records and history', async () => {
    const value = scenario();
    const first = await createFacilitatedPresentationRun(value, {
      runId: RUN_ID,
      timestamp: CREATED,
    });
    if (first.status !== 'created') throw new Error(first.status);
    const historical: PresentationEventLogV1 = {
      ...first.eventLog,
      format: PRESENTATION_EVENT_LOG_FORMAT_V1,
      v: PRESENTATION_EVENT_LOG_VERSION_V1,
      events: [],
    };
    const historicalRaw = serializePresentationRun(historical);
    localStorage.setItem(presentationRunStorageKey(value.id, RUN_ID), historicalRaw);
    expect(await resolveUsablePresentationRun(value)).toMatchObject({
      status: 'unavailable',
      reason: 'event-refused-version',
      runId: RUN_ID,
    });

    const nextRun = '22222222-2222-4222-8222-222222222222';
    const second = await createFacilitatedPresentationRun(value, {
      runId: nextRun,
      timestamp: LATER,
    });
    if (second.status !== 'created') throw new Error(second.status);

    expect(readPresentationCurrentRun(value.id)).toMatchObject({
      status: 'ok',
      value: { runId: nextRun },
    });
    expect(second.eventLog.format).toBe(PRESENTATION_EVENT_LOG_FORMAT);
    expect(localStorage.getItem(presentationRunStorageKey(value.id, RUN_ID))).toBe(historicalRaw);
    expect(readPresentationRun(value.id, RUN_ID)).toMatchObject({
      status: 'ok',
      log: { format: PRESENTATION_EVENT_LOG_FORMAT_V1 },
    });
    expect(readPresentationRun(value.id, nextRun)).toMatchObject({
      status: 'ok',
      log: { format: PRESENTATION_EVENT_LOG_FORMAT },
    });
    for (const runId of [RUN_ID, nextRun]) {
      expect(localStorage.getItem(facilitatedPlayStorageKey(value.id, runId))).not.toBeNull();
      expect(localStorage.getItem(presentationTimerStorageKey(value.id, runId))).not.toBeNull();
      expect(localStorage.getItem(presentationModeStateStorageKey(value.id, runId))).not.toBeNull();
    }
    expect(listPresentationRuns(value.id)).toMatchObject({
      status: 'ok',
      runs: [
        { status: 'ok', summary: { runId: RUN_ID } },
        { status: 'ok', summary: { runId: nextRun } },
      ],
    });
  });
});

describe('run-scoped ScenarioPlayer persistence adapter', () => {
  it('increments revisions on save and clear without touching ordinary Play', async () => {
    const value = scenario();
    const created = await createFacilitatedPresentationRun(value, {
      runId: RUN_ID,
      timestamp: CREATED,
    });
    if (created.status !== 'created') throw new Error(created.status);
    localStorage.setItem(`cynario_playlog_${value.id}`, 'ordinary-play-kept');
    const opened = openFacilitatedRunPersistence(value, created.binding, RUN_ID);
    if (opened.status !== 'ok') throw new Error(opened.status);
    expect(opened.persistence.read(value.id)).toEqual({ status: 'none' });

    const session = startSession(value, { seed: 42 });
    expect(opened.persistence.save(session.log)).toBe(true);
    expect(opened.persistence.snapshot()).toEqual({ status: 'durable', revision: 1, reason: null });
    expect(readFacilitatedPlay(value.id, RUN_ID, created.binding, value)).toMatchObject({
      status: 'ok',
      value: { revision: 1, playLog: { scenarioId: value.id } },
    });

    opened.persistence.clear(value.id);
    expect(opened.persistence.snapshot()).toEqual({ status: 'durable', revision: 2, reason: null });
    expect(readFacilitatedPlay(value.id, RUN_ID, created.binding, value)).toMatchObject({
      status: 'ok',
      value: { revision: 2, playLog: null },
    });
    expect(localStorage.getItem(`cynario_playlog_${value.id}`)).toBe('ordinary-play-kept');
  });

  it('persists an implicit Continue transition through the real facilitated adapter', async () => {
    const value = scenario();
    value.nodes[0].data.outputs = [];
    value.edges = [{ id: 'auto-edge', source: 'start', target: 'end' }];
    const created = await createFacilitatedPresentationRun(value, {
      runId: RUN_ID,
      timestamp: CREATED,
    });
    if (created.status !== 'created') throw new Error(created.status);
    localStorage.setItem(`cynario_playlog_${value.id}`, 'ordinary-play-kept');
    const opened = openFacilitatedRunPersistence(value, created.binding, RUN_ID);
    if (opened.status !== 'ok') throw new Error(opened.status);

    const advanced = recordChoice(value, startSession(value, { seed: 42 }), {
      id: 'continue',
    });
    expect(advanced.nodeId).toBe('end');
    expect(advanced.log.steps).toMatchObject([
      { nodeId: 'start', choice: 'continue' },
      { nodeId: 'end' },
    ]);
    expect(opened.persistence.save(advanced.log)).toBe(true);
    expect(opened.persistence.snapshot()).toEqual({
      status: 'durable',
      revision: 1,
      reason: null,
    });

    const persisted = readFacilitatedPlay(value.id, RUN_ID, created.binding, value);
    expect(persisted).toMatchObject({
      status: 'ok',
      value: {
        revision: 1,
        playLog: {
          steps: [{ nodeId: 'start', choice: 'continue' }, { nodeId: 'end' }],
        },
      },
    });
    await settleSaved(value, advanced.log);
    expect(await resolveUsablePresentationRun(value)).toMatchObject({
      status: 'usable',
      completed: true,
      facilitatedPlay: {
        revision: 1,
        playLog: { steps: [{ nodeId: 'start' }, { nodeId: 'end' }] },
      },
    });
    expect(localStorage.getItem(`cynario_playlog_${value.id}`)).toBe('ordinary-play-kept');
  });

  it('latches write failures and preserves corrupt/future bytes instead of overwriting', async () => {
    const value = scenario();
    const created = await createFacilitatedPresentationRun(value, {
      runId: RUN_ID,
      timestamp: CREATED,
    });
    if (created.status !== 'created') throw new Error(created.status);
    const session = startSession(value, { seed: 42 });
    const failed = openFacilitatedRunPersistence(value, created.binding, RUN_ID, {
      write: () => false,
    });
    if (failed.status !== 'ok') throw new Error(failed.status);
    expect(failed.persistence.save(session.log)).toBe(false);
    expect(failed.persistence.snapshot()).toMatchObject({
      status: 'failed',
      reason: 'write-failed',
      revision: 0,
    });
    expect(failed.persistence.save(session.log)).toBe(false);

    const key = facilitatedPlayStorageKey(value.id, RUN_ID);
    const corrupt = '{preserve';
    localStorage.setItem(key, corrupt);
    const reopened = openFacilitatedRunPersistence(value, created.binding, RUN_ID);
    expect(reopened).toEqual({ status: 'corrupt' });
    expect(localStorage.getItem(key)).toBe(corrupt);
  });

  it('refuses invalid logs and over-cap valid logs without changing stored bytes', async () => {
    const value = scenario();
    const created = await createFacilitatedPresentationRun(value, {
      runId: RUN_ID,
      timestamp: CREATED,
    });
    if (created.status !== 'created') throw new Error(created.status);
    const key = facilitatedPlayStorageKey(value.id, RUN_ID);
    const before = localStorage.getItem(key);
    const opened = openFacilitatedRunPersistence(value, created.binding, RUN_ID);
    if (opened.status !== 'ok') throw new Error(opened.status);
    const wrong = startSession({ ...value, id: 'other' }, { seed: 42 }).log;
    expect(opened.persistence.save(wrong)).toBe(false);
    expect(opened.persistence.snapshot()).toMatchObject({
      status: 'failed',
      reason: 'invalid-log',
    });
    expect(localStorage.getItem(key)).toBe(before);

    const anotherRun = '33333333-3333-4333-8333-333333333333';
    const second = await createFacilitatedPresentationRun(value, {
      runId: anotherRun,
      timestamp: LATER,
    });
    if (second.status !== 'created') throw new Error(second.status);
    const continueOutput = value.nodes[0].data.outputs?.[0];
    if (!continueOutput) throw new Error('missing Continue output');
    const large = recordChoice(
      value,
      startSession(value, { seed: 42 }),
      continueOutput,
      'x'.repeat(FACILITATED_PLAY_MAX_BYTES)
    ).log;
    const secondKey = facilitatedPlayStorageKey(value.id, anotherRun);
    const secondBefore = localStorage.getItem(secondKey);
    const capped = openFacilitatedRunPersistence(value, second.binding, anotherRun);
    if (capped.status !== 'ok') throw new Error(capped.status);
    expect(capped.persistence.save(large)).toBe(false);
    expect(capped.persistence.snapshot()).toMatchObject({ status: 'failed', reason: 'size-cap' });
    expect(localStorage.getItem(secondKey)).toBe(secondBefore);
  });
});

describe('presenter timer envelope', () => {
  it('starts paused, checkpoints without per-tick writes, pauses, resets, and reloads', async () => {
    const created = await createFacilitatedPresentationRun(scenario(), {
      runId: RUN_ID,
      timestamp: CREATED,
    });
    if (created.status !== 'created') throw new Error(created.status);
    const writes = vi.fn((key: string, value: string) => {
      localStorage.setItem(key, value);
      return true;
    });
    const opened = openPresentationTimer(scenario().id, RUN_ID, { write: writes });
    if (opened.status !== 'ok') throw new Error(opened.status);
    expect(opened.controller.elapsedMs(LATER)).toBe(0);
    expect(writes).not.toHaveBeenCalled();
    expect(opened.controller.start(CREATED)).toBe(true);
    expect(opened.controller.elapsedMs(LATER)).toBe(60_000);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(opened.controller.checkpoint(LATER)).toBe(true);
    expect(opened.controller.snapshot().timer).toMatchObject({
      revision: 2,
      accumulatedMs: 60_000,
      runningSince: LATER,
    });
    expect(opened.controller.pause('2026-08-28T10:02:00.000Z')).toBe(true);
    expect(opened.controller.snapshot().timer).toMatchObject({
      revision: 3,
      accumulatedMs: 120_000,
      runningSince: null,
    });
    expect(opened.controller.reset('2026-08-28T10:03:00.000Z')).toBe(true);
    expect(opened.controller.snapshot().timer).toMatchObject({
      revision: 4,
      accumulatedMs: 0,
      runningSince: null,
    });
    expect(readPresentationTimer(scenario().id, RUN_ID)).toMatchObject({
      status: 'ok',
      value: { revision: 4, accumulatedMs: 0 },
    });
  });

  it('bounds backward clocks and latches write failures', async () => {
    const created = await createFacilitatedPresentationRun(scenario(), {
      runId: RUN_ID,
      timestamp: CREATED,
    });
    if (created.status !== 'created') throw new Error(created.status);
    expect(
      presentationTimerElapsedMs(
        { ...created.timer, accumulatedMs: 10, runningSince: LATER },
        CREATED
      )
    ).toBe(10);
    const opened = openPresentationTimer(scenario().id, RUN_ID, { write: () => false });
    if (opened.status !== 'ok') throw new Error(opened.status);
    expect(opened.controller.start(CREATED)).toBe(false);
    expect(opened.controller.snapshot()).toMatchObject({
      status: 'failed',
      reason: 'write-failed',
      timer: { revision: 0 },
    });
  });
});

describe('prefix cleanup', () => {
  it('clears only the exact Scenario presenter pointer/play/timer/Mode prefixes', async () => {
    const value = scenario();
    await createFacilitatedPresentationRun(value, { runId: RUN_ID, timestamp: CREATED });
    localStorage.setItem(presentationCurrentRunStorageKey(`${value.id}-other`), 'keep');
    localStorage.setItem(facilitatedPlayStorageKey(`${value.id}-other`, RUN_ID), 'keep');
    localStorage.setItem(presentationTimerStorageKey(`${value.id}-other`, RUN_ID), 'keep');
    localStorage.setItem(presentationModeStateStorageKey(`${value.id}-other`, RUN_ID), 'keep');
    expect(clearPresenterSessionSidecars(value.id)).toBe(4);
    expect(localStorage.getItem(presentationCurrentRunStorageKey(value.id))).toBeNull();
    expect(localStorage.getItem(facilitatedPlayStorageKey(value.id, RUN_ID))).toBeNull();
    expect(localStorage.getItem(presentationTimerStorageKey(value.id, RUN_ID))).toBeNull();
    expect(localStorage.getItem(presentationModeStateStorageKey(value.id, RUN_ID))).toBeNull();
    expect(localStorage.getItem(presentationCurrentRunStorageKey(`${value.id}-other`))).toBe(
      'keep'
    );
    expect(localStorage.getItem(presentationModeStateStorageKey(`${value.id}-other`, RUN_ID))).toBe(
      'keep'
    );
    expect(
      JSON.parse(localStorage.getItem(presentationRunIndexStorageKey(value.id))!).format
    ).toBeDefined();
    expect(
      JSON.parse(localStorage.getItem(presentationRunStorageKey(value.id, RUN_ID))!).format
    ).toBe(PRESENTATION_EVENT_LOG_FORMAT);
  });
});
