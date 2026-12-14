import { beforeEach, describe, expect, it, vi } from 'vitest';
import { startSession } from '@/lib/runtime/playLog';
import type { Scenario } from '@/types/scenario';
import {
  presentationCurrentRunStorageKey,
  readPresentationRunSelection,
  serializePresentationCurrentRun,
  type PresentationRunSelection,
  type PresenterStorageLike,
} from './presentationCurrent';
import {
  openPresentationRecorder,
  presentationRouteIdentityFromPlayLog,
  presentationRunIndexStorageKey,
  presentationRunStorageKey,
  readPresentationRun,
  sceneEnteredData,
} from './presentationEventLog';
import {
  issueParticipantLaunchTicket,
  presenterLaunchTicketStorageKey,
  serializePresenterLaunchTicket,
} from './presenterLaunch';
import {
  openPresentationModeStateController,
  presentationModeStateStorageKey,
} from './presenterModeState';
import {
  createFacilitatedPresentationRun,
  facilitatedPlayStorageKey,
  openFacilitatedRunPersistence,
  openPresentationTimer,
  presentationTimerStorageKey,
  readPresentationCurrentRun,
} from './presenterSession';
import {
  FACILITATION_AI_LINEAGE_FORMAT,
  FACILITATION_AI_LINEAGE_VERSION,
  endAndRemoveCurrentPresentation,
  facilitationAiLineageStorageKey,
  writeFacilitationAiLineageForCurrentRun,
} from './presentationRunLifecycle';
import type { PresentationLockManagerLike } from './presentationScenarioLock';

const CREATED = '2026-09-04T10:00:00.000Z';
const LATER = '2026-09-04T10:01:00.000Z';
const RUN_ID = '11111111-1111-4111-8111-111111111111';
const RUN_ID_2 = '22222222-2222-4222-8222-222222222222';
const TICKET_ID = '33333333-3333-4333-8333-333333333333';

function scenario(): Scenario {
  return {
    id: 'scenario-lifecycle',
    version: '3.0',
    startNodeId: 'slides',
    meta: { title: 'Lifecycle fixture', created: CREATED, modified: CREATED },
    nodes: [
      {
        id: 'slides',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Slides',
          content: '# One',
          contentType: 'slides',
          sceneMode: 'slides',
          outputs: [{ id: 'continue', type: 'button', label: 'Continue' }],
        },
      },
      {
        id: 'end',
        type: 'node',
        position: { x: 100, y: 0 },
        data: { title: 'End', content: '', sceneMode: 'decision', outputs: [] },
      },
    ],
    edges: [{ id: 'edge', source: 'slides', target: 'end', sourceHandle: 'continue' }],
  };
}

function storageEntries(target: Storage = localStorage): Map<string, string> {
  return new Map(
    Array.from({ length: target.length }, (_, index) => target.key(index))
      .filter((key): key is string => key !== null)
      .map((key) => [key, target.getItem(key)!])
  );
}

async function createRun(runId = RUN_ID, timestamp = CREATED) {
  const created = await createFacilitatedPresentationRun(scenario(), {
    runId,
    timestamp,
    locks: null,
  });
  if (created.status !== 'created') throw new Error(created.status);
  return created;
}

function selection(): PresentationRunSelection {
  const selected = readPresentationRunSelection(scenario().id);
  if (selected.status !== 'ok') throw new Error(selected.status);
  return selected.selection;
}

function lineageRaw(
  binding: Awaited<ReturnType<typeof createRun>>['binding'],
  runId = RUN_ID
): string {
  const baseDigest = `sha256-${'a'.repeat(64)}`;
  return JSON.stringify({
    format: FACILITATION_AI_LINEAGE_FORMAT,
    v: FACILITATION_AI_LINEAGE_VERSION,
    binding,
    runId,
    revision: 0,
    packId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    baseDigest,
    lastUpdateSequence: 0,
    lastUpdateDigest: null,
    lastExportedEventSequence: 0,
    status: 'prepared',
    prepared: {
      kind: 'base',
      digest: baseDigest,
      updateSequence: 0,
      parentDigest: null,
      eventCursor: 0,
      preparedAt: CREATED,
    },
    lastTransferredAt: null,
    updatedAt: CREATED,
  });
}

class SerialLockManager implements PresentationLockManagerLike {
  private tails = new Map<string, Promise<void>>();

  request<T>(
    name: string,
    _options: { mode: 'exclusive'; signal?: AbortSignal },
    callback: () => T | PromiseLike<T>
  ): Promise<T> {
    const prior = this.tails.get(name) ?? Promise.resolve();
    const result = prior.then(() => callback());
    this.tails.set(
      name,
      result.then(
        () => undefined,
        () => undefined
      )
    );
    return result;
  }
}

beforeEach(() => localStorage.clear());

describe('immutable current-presentation selection', () => {
  it('captures the exact raw pointer token and a frozen parsed binding', async () => {
    const created = await createRun();
    const selected = selection();

    expect(selected).toEqual({
      scenarioId: scenario().id,
      runId: RUN_ID,
      pointerToken: localStorage.getItem(presentationCurrentRunStorageKey(scenario().id)),
      binding: created.binding,
    });
    expect(Object.isFrozen(selected)).toBe(true);
    expect(Object.isFrozen(selected.binding)).toBe(true);
  });
});

describe('exact current-run removal', () => {
  it('removes only exact run records, corrupt exact lineage, and strict matching tickets', async () => {
    const first = await createRun();
    const targetPointer = localStorage.getItem(presentationCurrentRunStorageKey(scenario().id))!;
    await createRun(RUN_ID_2, LATER);
    localStorage.setItem(presentationCurrentRunStorageKey(scenario().id), targetPointer);

    const targetLineageKey = facilitationAiLineageStorageKey(scenario().id, RUN_ID);
    localStorage.setItem(targetLineageKey, '{corrupt-exact-lineage');
    const otherLineageKey = facilitationAiLineageStorageKey(scenario().id, RUN_ID_2);
    localStorage.setItem(otherLineageKey, 'other-lineage-kept');

    const issued = issueParticipantLaunchTicket(
      {
        scenarioId: scenario().id,
        runId: RUN_ID,
        binding: first.binding,
        expectedOrigin: 'https://cynar.io',
        sessionNonce: TICKET_ID,
        now: CREATED,
      },
      localStorage
    );
    if (issued.status !== 'issued') throw new Error(issued.status);
    const ownedTicketKey = presenterLaunchTicketStorageKey(scenario().id, issued.ticketId);

    const corruptTicketKey = presenterLaunchTicketStorageKey(scenario().id, TICKET_ID);
    localStorage.setItem(corruptTicketKey, '{corrupt-ticket-kept');
    const unrelatedTicketKey = presenterLaunchTicketStorageKey(scenario().id, RUN_ID_2);
    localStorage.setItem(
      unrelatedTicketKey,
      serializePresenterLaunchTicket({
        ...issued.ticket,
        runId: RUN_ID_2,
      })
    );

    const preserved = new Map<string, string>([
      [`cynario_playlog_${scenario().id}`, 'ordinary-player-run'],
      [`cynario_result_${scenario().id}`, 'result-kept'],
      ['cynario_preferences', 'preferences-kept'],
      ['cynario_workspace', 'workspace-kept'],
      ['cynario_asset_unrelated', 'asset-kept'],
      ['external-file-receipt', 'external-kept'],
      [corruptTicketKey, '{corrupt-ticket-kept'],
      [unrelatedTicketKey, localStorage.getItem(unrelatedTicketKey)!],
      [otherLineageKey, 'other-lineage-kept'],
    ]);
    for (const [key, raw] of preserved) localStorage.setItem(key, raw);
    const otherRunRecords = [
      presentationRunStorageKey(scenario().id, RUN_ID_2),
      facilitatedPlayStorageKey(scenario().id, RUN_ID_2),
      presentationTimerStorageKey(scenario().id, RUN_ID_2),
      presentationModeStateStorageKey(scenario().id, RUN_ID_2),
    ];
    const otherBefore = new Map(otherRunRecords.map((key) => [key, localStorage.getItem(key)!]));

    const result = await endAndRemoveCurrentPresentation(selection(), { lockManager: null });

    expect(result).toEqual({
      status: 'removed',
      runId: RUN_ID,
      removedRecords: 6,
      removedTickets: 1,
    });
    expect(localStorage.getItem(presentationCurrentRunStorageKey(scenario().id))).toBeNull();
    for (const key of [
      presentationRunStorageKey(scenario().id, RUN_ID),
      facilitatedPlayStorageKey(scenario().id, RUN_ID),
      presentationTimerStorageKey(scenario().id, RUN_ID),
      presentationModeStateStorageKey(scenario().id, RUN_ID),
      targetLineageKey,
      ownedTicketKey,
    ]) {
      expect(localStorage.getItem(key), key).toBeNull();
    }
    expect(
      JSON.parse(localStorage.getItem(presentationRunIndexStorageKey(scenario().id))!)
    ).toEqual({
      format: 'cynario-presentation-events-index/1',
      scenarioId: scenario().id,
      runIds: [RUN_ID_2],
    });
    for (const [key, raw] of preserved) expect(localStorage.getItem(key), key).toBe(raw);
    for (const [key, raw] of otherBefore) expect(localStorage.getItem(key), key).toBe(raw);
  });

  it('is idempotent once the exact pointer is absent', async () => {
    await createRun();
    const selected = selection();
    expect((await endAndRemoveCurrentPresentation(selected, { lockManager: null })).status).toBe(
      'removed'
    );
    expect(await endAndRemoveCurrentPresentation(selected, { lockManager: null })).toEqual({
      status: 'already-removed',
      runId: RUN_ID,
    });
  });

  it('returns changed for any different valid raw pointer token without mutation', async () => {
    await createRun();
    const selected = selection();
    const pointer = readPresentationCurrentRun(scenario().id);
    if (pointer.status !== 'ok') throw new Error(pointer.status);
    const changedRaw = serializePresentationCurrentRun({ ...pointer.value, selectedAt: LATER });
    localStorage.setItem(presentationCurrentRunStorageKey(scenario().id), changedRaw);
    const before = storageEntries();

    const result = await endAndRemoveCurrentPresentation(selected, { lockManager: null });

    expect(result).toMatchObject({
      status: 'changed',
      expectedRunId: RUN_ID,
      current: { runId: RUN_ID, pointerToken: changedRaw },
    });
    expect(storageEntries()).toEqual(before);
  });

  it('blocks a corrupt replacement pointer as unidentifiable without mutation', async () => {
    await createRun();
    const selected = selection();
    localStorage.setItem(presentationCurrentRunStorageKey(scenario().id), '{corrupt-pointer');
    const before = storageEntries();

    expect(await endAndRemoveCurrentPresentation(selected, { lockManager: null })).toEqual({
      status: 'blocked',
      runId: RUN_ID,
      reason: 'unidentifiable-pointer',
    });
    expect(storageEntries()).toEqual(before);
  });

  it.each([
    ['missing', null],
    ['corrupt', '{bad-index'],
    ['future', JSON.stringify({ format: 'cynario-presentation-events-index/2' })],
    [
      'target absent',
      JSON.stringify({
        format: 'cynario-presentation-events-index/1',
        scenarioId: scenario().id,
        runIds: [RUN_ID_2],
      }),
    ],
  ])('blocks an unsafe %s event index without mutation', async (_label, raw) => {
    await createRun();
    const selected = selection();
    const key = presentationRunIndexStorageKey(scenario().id);
    if (raw === null) localStorage.removeItem(key);
    else localStorage.setItem(key, raw);
    const before = storageEntries();

    expect(await endAndRemoveCurrentPresentation(selected, { lockManager: null })).toEqual({
      status: 'blocked',
      runId: RUN_ID,
      reason: 'unsafe-event-index',
    });
    expect(storageEntries()).toEqual(before);
  });

  it('blocks unavailable storage before mutation', async () => {
    await createRun();
    const unavailable: PresenterStorageLike = {
      get length(): number {
        throw new DOMException('blocked', 'SecurityError');
      },
      getItem() {
        throw new DOMException('blocked', 'SecurityError');
      },
      setItem() {
        throw new DOMException('blocked', 'SecurityError');
      },
      removeItem() {
        throw new DOMException('blocked', 'SecurityError');
      },
      key() {
        throw new DOMException('blocked', 'SecurityError');
      },
    };
    expect(
      await endAndRemoveCurrentPresentation(selection(), {
        storage: unavailable,
        lockManager: null,
      })
    ).toEqual({ status: 'blocked', runId: RUN_ID, reason: 'storage-unavailable' });
  });
});

describe('verified rollback', () => {
  async function seededMutationFixture() {
    const created = await createRun();
    localStorage.setItem(
      facilitationAiLineageStorageKey(scenario().id, RUN_ID),
      lineageRaw(created.binding)
    );
    const issued = issueParticipantLaunchTicket(
      {
        scenarioId: scenario().id,
        runId: RUN_ID,
        binding: created.binding,
        expectedOrigin: 'https://cynar.io',
        sessionNonce: TICKET_ID,
        now: CREATED,
      },
      localStorage
    );
    if (issued.status !== 'issued') throw new Error(issued.status);
    return {
      selected: selection(),
      ticketKey: presenterLaunchTicketStorageKey(scenario().id, issued.ticketId),
      before: storageEntries(),
    };
  }

  it('restores exact snapshots after every index/body/lineage/ticket/pointer mutation-step failure', async () => {
    const failKeys = [
      presentationRunIndexStorageKey(scenario().id),
      presentationRunStorageKey(scenario().id, RUN_ID),
      facilitatedPlayStorageKey(scenario().id, RUN_ID),
      presentationTimerStorageKey(scenario().id, RUN_ID),
      presentationModeStateStorageKey(scenario().id, RUN_ID),
      facilitationAiLineageStorageKey(scenario().id, RUN_ID),
      'ticket',
      presentationCurrentRunStorageKey(scenario().id),
    ];

    for (const failKey of failKeys) {
      localStorage.clear();
      const fixture = await seededMutationFixture();
      const actualFailKey = failKey === 'ticket' ? fixture.ticketKey : failKey;
      let failed = false;
      const write = (key: string, raw: string) => {
        if (!failed && key === actualFailKey) {
          failed = true;
          return false;
        }
        localStorage.setItem(key, raw);
        return true;
      };
      const remove = (key: string) => {
        if (!failed && key === actualFailKey) {
          failed = true;
          return false;
        }
        localStorage.removeItem(key);
        return true;
      };

      const result = await endAndRemoveCurrentPresentation(fixture.selected, {
        lockManager: null,
        write,
        remove,
      });

      expect(result.status, actualFailKey).toBe('failed-rolled-back');
      expect(storageEntries(), actualFailKey).toEqual(fixture.before);
    }
  });

  it('detects final target-absence verification failure and restores the complete snapshot', async () => {
    const fixture = await seededMutationFixture();
    const eventKey = presentationRunStorageKey(scenario().id, RUN_ID);
    const eventRaw = fixture.before.get(eventKey)!;
    const pointerKey = presentationCurrentRunStorageKey(scenario().id);

    const result = await endAndRemoveCurrentPresentation(fixture.selected, {
      lockManager: null,
      write(key, raw) {
        localStorage.setItem(key, raw);
        return true;
      },
      remove(key) {
        localStorage.removeItem(key);
        if (key === pointerKey) localStorage.setItem(eventKey, eventRaw);
        return true;
      },
    });

    expect(result).toEqual({
      status: 'failed-rolled-back',
      runId: RUN_ID,
      reason: 'verification-failed',
    });
    expect(storageEntries()).toEqual(fixture.before);
  });

  it('returns indeterminate when reverse-order rollback cannot be written and verified', async () => {
    const fixture = await seededMutationFixture();
    const playKey = facilitatedPlayStorageKey(scenario().id, RUN_ID);
    const eventKey = presentationRunStorageKey(scenario().id, RUN_ID);
    let rollback = false;
    const result = await endAndRemoveCurrentPresentation(fixture.selected, {
      lockManager: null,
      write(key, raw) {
        if (rollback && key === eventKey) return false;
        localStorage.setItem(key, raw);
        return true;
      },
      remove(key) {
        if (key === playKey && !rollback) {
          rollback = true;
          return false;
        }
        localStorage.removeItem(key);
        return true;
      },
    });

    expect(result).toEqual({
      status: 'indeterminate',
      runId: RUN_ID,
      reason: 'record-remove-failed',
    });
    expect(localStorage.getItem(eventKey)).toBeNull();
  });

  it('rolls back exact records and reports changed if ownership changes before pointer removal', async () => {
    const fixture = await seededMutationFixture();
    const pointer = readPresentationCurrentRun(scenario().id);
    if (pointer.status !== 'ok') throw new Error(pointer.status);
    const changedRaw = serializePresentationCurrentRun({
      ...pointer.value,
      runId: RUN_ID_2,
      selectedAt: LATER,
    });
    const eventKey = presentationRunStorageKey(scenario().id, RUN_ID);
    const indexKey = presentationRunIndexStorageKey(scenario().id);
    let changed = false;

    const result = await endAndRemoveCurrentPresentation(fixture.selected, {
      lockManager: null,
      remove(key) {
        localStorage.removeItem(key);
        if (key === eventKey && !changed) {
          changed = true;
          localStorage.setItem(
            indexKey,
            JSON.stringify({
              format: 'cynario-presentation-events-index/1',
              scenarioId: scenario().id,
              runIds: [RUN_ID_2],
            })
          );
          localStorage.setItem(presentationCurrentRunStorageKey(scenario().id), changedRaw);
        }
        return true;
      },
      write(key, raw) {
        localStorage.setItem(key, raw);
        return true;
      },
    });

    expect(result).toMatchObject({
      status: 'changed',
      current: { runId: RUN_ID_2, pointerToken: changedRaw },
    });
    expect(localStorage.getItem(presentationCurrentRunStorageKey(scenario().id))).toBe(changedRaw);
    expect(JSON.parse(localStorage.getItem(indexKey)!)).toMatchObject({
      scenarioId: scenario().id,
      runIds: [RUN_ID, RUN_ID_2],
    });
    for (const [key, raw] of fixture.before) {
      if (key === presentationCurrentRunStorageKey(scenario().id) || key === indexKey) continue;
      expect(localStorage.getItem(key), key).toBe(raw);
    }
  });

  it('preserves a new run selected after old-pointer removal and rolls back only the old run', async () => {
    const fixture = await seededMutationFixture();
    const pointer = readPresentationCurrentRun(scenario().id);
    if (pointer.status !== 'ok') throw new Error(pointer.status);
    const changedRaw = serializePresentationCurrentRun({
      ...pointer.value,
      runId: RUN_ID_2,
      selectedAt: LATER,
    });
    const pointerKey = presentationCurrentRunStorageKey(scenario().id);
    const indexKey = presentationRunIndexStorageKey(scenario().id);
    let changed = false;

    const result = await endAndRemoveCurrentPresentation(fixture.selected, {
      lockManager: null,
      remove(key) {
        localStorage.removeItem(key);
        if (key === pointerKey && !changed) {
          changed = true;
          localStorage.setItem(
            indexKey,
            JSON.stringify({
              format: 'cynario-presentation-events-index/1',
              scenarioId: scenario().id,
              runIds: [RUN_ID_2],
            })
          );
          localStorage.setItem(pointerKey, changedRaw);
        }
        return true;
      },
      write(key, raw) {
        localStorage.setItem(key, raw);
        return true;
      },
    });

    expect(result).toMatchObject({
      status: 'changed',
      current: { runId: RUN_ID_2, pointerToken: changedRaw },
    });
    expect(localStorage.getItem(pointerKey)).toBe(changedRaw);
    expect(JSON.parse(localStorage.getItem(indexKey)!)).toMatchObject({
      scenarioId: scenario().id,
      runIds: [RUN_ID, RUN_ID_2],
    });
    for (const [key, raw] of fixture.before) {
      if (key === pointerKey || key === indexKey) continue;
      expect(localStorage.getItem(key), key).toBe(raw);
    }
  });
});

describe('shared lock and optimistic fallback', () => {
  it('serializes remove then Start new under one per-Scenario Web Lock', async () => {
    const locks = new SerialLockManager();
    await createFacilitatedPresentationRun(scenario(), {
      runId: RUN_ID,
      timestamp: CREATED,
      locks,
    });
    const selected = selection();

    const remove = endAndRemoveCurrentPresentation(selected, { lockManager: locks });
    const start = createFacilitatedPresentationRun(scenario(), {
      runId: RUN_ID_2,
      timestamp: LATER,
      locks,
    });
    const [removed, created] = await Promise.all([remove, start]);

    expect(removed.status).toBe('removed');
    expect(created.status).toBe('created');
    expect(readPresentationCurrentRun(scenario().id)).toMatchObject({
      status: 'ok',
      value: { runId: RUN_ID_2 },
    });
    expect(readPresentationRun(scenario().id, RUN_ID).status).toBe('none');
    expect(readPresentationRun(scenario().id, RUN_ID_2).status).toBe('ok');
  });

  it('uses no-lock optimistic raw-pointer fallback and removes a partial competing Start', async () => {
    await createRun();
    const prior = readPresentationCurrentRun(scenario().id);
    if (prior.status !== 'ok') throw new Error(prior.status);
    const changedRaw = serializePresentationCurrentRun({ ...prior.value, selectedAt: LATER });
    const modeKey = presentationModeStateStorageKey(scenario().id, RUN_ID_2);

    const result = await createFacilitatedPresentationRun(scenario(), {
      runId: RUN_ID_2,
      timestamp: LATER,
      locks: null,
      write(key, raw) {
        localStorage.setItem(key, raw);
        if (key === modeKey) {
          localStorage.setItem(presentationCurrentRunStorageKey(scenario().id), changedRaw);
        }
        return true;
      },
    });

    expect(result).toEqual({ status: 'blocked' });
    expect(localStorage.getItem(presentationCurrentRunStorageKey(scenario().id))).toBe(changedRaw);
    expect(readPresentationRun(scenario().id, RUN_ID_2).status).toBe('none');
    expect(localStorage.getItem(facilitatedPlayStorageKey(scenario().id, RUN_ID_2))).toBeNull();
    expect(localStorage.getItem(presentationTimerStorageKey(scenario().id, RUN_ID_2))).toBeNull();
    expect(localStorage.getItem(modeKey)).toBeNull();
  });

  it('restores the prior pointer when no-lock post-write index verification loses the new run', async () => {
    await createRun();
    const pointerKey = presentationCurrentRunStorageKey(scenario().id);
    const indexKey = presentationRunIndexStorageKey(scenario().id);
    const priorPointer = localStorage.getItem(pointerKey)!;

    const result = await createFacilitatedPresentationRun(scenario(), {
      runId: RUN_ID_2,
      timestamp: LATER,
      locks: null,
      write(key, raw) {
        localStorage.setItem(key, raw);
        if (key === pointerKey) {
          localStorage.setItem(
            indexKey,
            JSON.stringify({
              format: 'cynario-presentation-events-index/1',
              scenarioId: scenario().id,
              runIds: [RUN_ID],
            })
          );
        }
        return true;
      },
    });

    expect(result).toEqual({ status: 'blocked' });
    expect(localStorage.getItem(pointerKey)).toBe(priorPointer);
    expect(readPresentationRun(scenario().id, RUN_ID).status).toBe('ok');
    expect(readPresentationRun(scenario().id, RUN_ID_2).status).toBe('none');
  });
});

describe('stale writer refusal', () => {
  it('prevents event, Play, timer, Mode, and lineage writes from recreating invalidated records', async () => {
    const value = scenario();
    const playLog = startSession(value, { seed: 42 }).log;

    // Event writer: invalidate during the exact write and prove post-write cleanup.
    let created = await createRun();
    let recorder = await openPresentationRecorder(value, RUN_ID, {
      requireCurrentOwnership: true,
      write(key, raw) {
        localStorage.setItem(key, raw);
        localStorage.removeItem(presentationCurrentRunStorageKey(value.id));
        return true;
      },
    });
    if (recorder.status !== 'ok') throw new Error(recorder.status);
    const route = presentationRouteIdentityFromPlayLog(playLog);
    if (!route) throw new Error('missing route');
    await expect(
      recorder.recorder.commit({
        route,
        scene: sceneEnteredData(value.nodes[0]),
        slide: { sceneId: 'slides', sceneMode: 'slides', position: { horizontal: 0, vertical: 0 } },
        occurredAt: LATER,
      })
    ).resolves.toEqual({ status: 'ownership-lost' });
    expect(localStorage.getItem(presentationRunStorageKey(value.id, RUN_ID))).toBeNull();

    // Play writer.
    localStorage.clear();
    created = await createRun();
    const play = openFacilitatedRunPersistence(value, created.binding, RUN_ID, {
      write(key, raw) {
        localStorage.setItem(key, raw);
        localStorage.removeItem(presentationCurrentRunStorageKey(value.id));
        return true;
      },
    });
    if (play.status !== 'ok') throw new Error(play.status);
    expect(play.persistence.save(playLog)).toBe(false);
    expect(play.persistence.snapshot()).toMatchObject({ reason: 'ownership-lost' });
    expect(localStorage.getItem(facilitatedPlayStorageKey(value.id, RUN_ID))).toBeNull();

    // Timer writer.
    localStorage.clear();
    await createRun();
    const timer = openPresentationTimer(value.id, RUN_ID, {
      write(key, raw) {
        localStorage.setItem(key, raw);
        localStorage.removeItem(presentationCurrentRunStorageKey(value.id));
        return true;
      },
    });
    if (timer.status !== 'ok') throw new Error(timer.status);
    expect(timer.controller.start(LATER)).toBe(false);
    expect(timer.controller.snapshot()).toMatchObject({ reason: 'ownership-lost' });
    expect(localStorage.getItem(presentationTimerStorageKey(value.id, RUN_ID))).toBeNull();

    // Mode writer.
    localStorage.clear();
    created = await createRun();
    const mode = openPresentationModeStateController(value, created.binding, RUN_ID, null, {
      requireCurrentOwnership: true,
      write(key, raw) {
        localStorage.setItem(key, raw);
        localStorage.removeItem(presentationCurrentRunStorageKey(value.id));
        return true;
      },
    });
    if (mode.status !== 'ok') throw new Error(mode.status);
    expect(
      mode.controller.set(
        { mode: 'slides', sceneId: 'slides', position: { horizontal: 0, vertical: 0 } },
        playLog,
        LATER
      )
    ).toBe(false);
    expect(mode.controller.snapshot()).toMatchObject({ reason: 'ownership-lost' });
    expect(localStorage.getItem(presentationModeStateStorageKey(value.id, RUN_ID))).toBeNull();

    // Lineage writer.
    localStorage.clear();
    created = await createRun();
    const raw = lineageRaw(created.binding);
    const lineage = writeFacilitationAiLineageForCurrentRun(
      { scenarioId: value.id, runId: RUN_ID, binding: created.binding, raw },
      {
        storage: localStorage,
        write(key, body) {
          localStorage.setItem(key, body);
          localStorage.removeItem(presentationCurrentRunStorageKey(value.id));
          return true;
        },
      }
    );
    expect(lineage).toEqual({ status: 'ownership-lost' });
    expect(localStorage.getItem(facilitationAiLineageStorageKey(value.id, RUN_ID))).toBeNull();
  });

  it('refuses stale controllers after completed exact removal without invoking writes', async () => {
    const value = scenario();
    const created = await createRun();
    const writes = vi.fn(() => true);
    const play = openFacilitatedRunPersistence(value, created.binding, RUN_ID, { write: writes });
    const timer = openPresentationTimer(value.id, RUN_ID, { write: writes });
    const mode = openPresentationModeStateController(value, created.binding, RUN_ID, null, {
      write: writes,
      requireCurrentOwnership: true,
    });
    if (play.status !== 'ok' || timer.status !== 'ok' || mode.status !== 'ok') {
      throw new Error('failed to open stale-writer fixture');
    }
    expect((await endAndRemoveCurrentPresentation(selection(), { lockManager: null })).status).toBe(
      'removed'
    );
    const playLog = startSession(value, { seed: 42 }).log;

    expect(play.persistence.save(playLog)).toBe(false);
    expect(timer.controller.start(LATER)).toBe(false);
    expect(
      mode.controller.set(
        { mode: 'slides', sceneId: 'slides', position: { horizontal: 0, vertical: 0 } },
        playLog,
        LATER
      )
    ).toBe(false);
    expect(writes).not.toHaveBeenCalled();
    expect(localStorage.getItem(facilitatedPlayStorageKey(value.id, RUN_ID))).toBeNull();
    expect(localStorage.getItem(presentationTimerStorageKey(value.id, RUN_ID))).toBeNull();
    expect(localStorage.getItem(presentationModeStateStorageKey(value.id, RUN_ID))).toBeNull();
  });
});
