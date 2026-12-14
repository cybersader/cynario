import {
  syntheticRunContext,
  historicalFacilitationPackage,
} from './facilitationRunContext.fixture';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { scenarioContentFingerprint } from '@/lib/learning/contentFingerprint';
import { saveScenarioProvenance } from '@/lib/scenarioProvenance';
import type { Scenario } from '@/types/scenario';
import {
  FACILITATION_PACK_FORMAT,
  buildFacilitationBasePack,
  buildFacilitationUpdate,
  type FacilitationPackV2,
  type FacilitationTransferPackage,
  type FacilitationRunCoordinate,
  type FacilitationUpdateV2,
} from './facilitationContracts';
import {
  FACILITATION_AI_LINEAGE_FORMAT,
  clearFacilitationAiLineageForScenario,
  facilitationAiLineageStorageKey,
  inspectSerializedFacilitationAiLineage,
  markFacilitationAiLineageTransferred,
  prepareFacilitationAiLineage,
  readFacilitationAiLineage,
  transferPreparedFacilitation,
} from './facilitationLineage';
import {
  presentationCurrentRunStorageKey,
  serializePresentationCurrentRun,
} from './presentationCurrent';
import type { PresentationEventLogV3 } from './presentationEventLog';

const CREATED = '2026-09-04T10:00:00.000Z';
const TRANSFERRED = '2026-09-04T10:01:00.000Z';
const UPDATED = '2026-09-04T10:02:00.000Z';
const RUN_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_RUN_ID = '22222222-2222-4222-8222-222222222222';
const PACK_ID = '33333333-3333-4333-8333-333333333333';

function scenario(id = 'facilitation-lineage'): Scenario {
  return {
    id,
    version: '3.0',
    startNodeId: 'start',
    meta: { title: 'Lineage fixture', created: CREATED, modified: CREATED },
    nodes: [
      {
        id: 'start',
        type: 'decision',
        position: { x: 0, y: 0 },
        data: {
          title: 'Start',
          content: 'Visible content',
          sceneMode: 'decision',
          outputs: [{ id: 'proceed', type: 'button', label: 'Continue' }],
        },
      },
      {
        id: 'end',
        type: 'outcome',
        position: { x: 100, y: 0 },
        data: { title: 'End', content: '', sceneMode: 'decision', outputs: [] },
      },
    ],
    edges: [{ id: 'edge', source: 'start', target: 'end', sourceHandle: 'proceed' }],
  };
}

async function coordinate(eventCursor = 0): Promise<FacilitationRunCoordinate> {
  const value = scenario();
  return {
    binding: {
      scenarioId: value.id,
      schemaVersion: value.version,
      scenarioModified: value.meta.modified,
      contentFingerprint: await scenarioContentFingerprint(value),
    },
    runId: RUN_ID,
    sceneId: 'start',
    playRevision: eventCursor + 1,
    modeStateRevision: 0,
    timerRevision: 0,
    eventRevision: eventCursor,
    eventCursor,
  };
}

function selectCurrent(value: FacilitationRunCoordinate): void {
  localStorage.setItem(
    presentationCurrentRunStorageKey(value.binding.scenarioId),
    serializePresentationCurrentRun({
      format: 'cynario-presentation-current/1',
      v: 1,
      binding: value.binding,
      runId: value.runId,
      selectedAt: CREATED,
    })
  );
}

async function basePack(value: FacilitationRunCoordinate): Promise<FacilitationPackV2> {
  const built = await buildFacilitationBasePack({
    scenario: scenario(),
    coordinate: value,
    runContext: syntheticRunContext(scenario(), value, CREATED),
    request: 'Help facilitate this decision.',
    packId: PACK_ID,
    createdAt: CREATED,
  });
  if (built.status !== 'ready') throw new Error(built.reason);
  return built.value;
}

function eventLog(value: FacilitationRunCoordinate): PresentationEventLogV3 {
  return {
    format: 'cynario-presentation-events/3',
    v: 3,
    binding: value.binding,
    run: { id: RUN_ID, revision: value.eventRevision, createdAt: CREATED, updatedAt: UPDATED },
    incomplete: null,
    events:
      value.eventCursor === 0
        ? []
        : [
            {
              seq: 1,
              eventId: `${value.runId}:1`,
              occurrence: 1,
              occurrenceId: `${value.runId}:occurrence:1`,
              occurrenceKey: `sha256-${'a'.repeat(64)}`,
              occurredAt: UPDATED,
              type: 'scene.entered',
              data: { sceneId: 'start', sceneMode: 'decision' },
            },
          ],
  };
}

async function updatePack(
  value: FacilitationRunCoordinate,
  base: FacilitationPackV2
): Promise<FacilitationUpdateV2> {
  const built = await buildFacilitationUpdate({
    scenario: scenario(),
    coordinate: value,
    eventLog: eventLog(value),
    runContext: syntheticRunContext(scenario(), value, UPDATED, eventLog(value)),
    priorEventCursor: 0,
    request: 'What should I ask next?',
    packId: PACK_ID,
    baseDigest: base.manifest.combinedDigest,
    updateSequence: 1,
    parentDigest: base.manifest.combinedDigest,
    createdAt: UPDATED,
  });
  if (built.status !== 'ready') throw new Error(built.reason);
  return built.value;
}

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('facilitation AI lineage', () => {
  it.each(['legacy', 'consultation'] as const)(
    'continues a transferred %s v1 Base and v1 Update chain with v2 without resetting identities',
    async (profile) => {
      const run = await coordinate();
      selectCurrent(run);
      const oldBase = historicalFacilitationPackage(await basePack(run), profile);
      const preparedBase = prepareFacilitationAiLineage(oldBase, { expectedRaw: null });
      expect(preparedBase.status).toBe('written');
      if (preparedBase.status !== 'written') return;
      const transferredBase = markFacilitationAiLineageTransferred(preparedBase.raw, TRANSFERRED);
      expect(transferredBase.status).toBe('written');
      if (transferredBase.status !== 'written') return;
      const oldUpdateBuild = await buildFacilitationUpdate({
        scenario: scenario(),
        coordinate: run,
        eventLog: eventLog(run),
        runContext: syntheticRunContext(scenario(), run, UPDATED, eventLog(run)),
        priorEventCursor: 0,
        request: 'Historical update',
        packId: PACK_ID,
        baseDigest: oldBase.manifest.combinedDigest,
        updateSequence: 1,
        parentDigest: oldBase.manifest.combinedDigest,
        createdAt: UPDATED,
      });
      expect(oldUpdateBuild.status).toBe('ready');
      if (oldUpdateBuild.status !== 'ready') return;
      const oldUpdate = historicalFacilitationPackage(oldUpdateBuild.value, profile);
      const preparedUpdate = prepareFacilitationAiLineage(oldUpdate, {
        expectedRaw: transferredBase.raw,
      });
      expect(preparedUpdate.status).toBe('written');
      if (preparedUpdate.status !== 'written') return;
      const transferredUpdate = markFacilitationAiLineageTransferred(preparedUpdate.raw, UPDATED);
      expect(transferredUpdate.status).toBe('written');
      if (transferredUpdate.status !== 'written') return;
      const reloaded = readFacilitationAiLineage(scenario().id, run.runId, run.binding);
      expect(reloaded.status).toBe('ok');
      if (reloaded.status !== 'ok') return;
      const current = await buildFacilitationUpdate({
        scenario: scenario(),
        coordinate: run,
        eventLog: eventLog(run),
        runContext: syntheticRunContext(scenario(), run, UPDATED, eventLog(run)),
        priorEventCursor: reloaded.value.lastExportedEventSequence,
        request: 'New current run question',
        packId: reloaded.value.packId,
        baseDigest: reloaded.value.baseDigest,
        updateSequence: reloaded.value.lastUpdateSequence + 1,
        parentDigest: reloaded.value.lastUpdateDigest!,
        createdAt: UPDATED,
      });
      expect(current.status).toBe('ready');
      if (current.status !== 'ready') return;
      expect(current.value.v).toBe(2);
      expect(current.value.manifest).toMatchObject({
        packId: PACK_ID,
        baseDigest: oldBase.manifest.combinedDigest,
        parentDigest: oldUpdate.manifest.combinedDigest,
        updateSequence: 2,
      });
      expect(
        prepareFacilitationAiLineage(current.value, { expectedRaw: reloaded.raw }).status
      ).toBe('written');
      expect(
        prepareFacilitationAiLineage(current.value, { expectedRaw: transferredBase.raw }).status
      ).not.toBe('written');
    }
  );

  it.each(['revoked', 'throws'] as const)(
    'rechecks live v2 consent immediately after the last coordinate await when consent %s',
    async (failure) => {
      const run = await coordinate();
      selectCurrent(run);
      const pack = await basePack(run);
      const prepared = prepareFacilitationAiLineage(pack, { expectedRaw: null });
      expect(prepared.status).toBe('written');
      if (prepared.status !== 'written') return;
      const transfer = vi.fn(async () => true);
      const write = vi.fn();
      let consent = true;
      let reads = 0;
      let reached!: () => void;
      const waiting = new Promise<void>((resolve) => {
        reached = resolve;
      });
      let release!: () => void;
      const pause = new Promise<void>((resolve) => {
        release = resolve;
      });
      const confirmRunContext = vi.fn((value: FacilitationTransferPackage) => {
        expect(value.manifest.combinedDigest).toBe(pack.manifest.combinedDigest);
        if (!consent && failure === 'throws') throw new Error('Synthetic consent observer failure');
        return consent;
      });
      const pending = transferPreparedFacilitation({
        scenario: scenario(),
        packageValue: pack,
        expectedPreparedRaw: prepared.raw,
        confirmRunContext,
        transfer,
        write,
        isReady: () => true,
        resolveCoordinate: async () => {
          if (++reads === 2) {
            reached();
            await pause;
          }
          return { status: 'ok', coordinate: run };
        },
      });
      await waiting;
      expect(confirmRunContext).toHaveBeenCalledTimes(1);
      consent = false;
      release();
      expect(await pending).toEqual({ status: 'confirmation-failed' });
      expect(confirmRunContext).toHaveBeenCalledTimes(2);
      expect(transfer).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
      expect(localStorage.getItem(facilitationAiLineageStorageKey(scenario().id, run.runId))).toBe(
        prepared.raw
      );
    }
  );

  it('does not let protected-source consent substitute for fresh expanded v2 context consent', async () => {
    const run = await coordinate();
    selectCurrent(run);
    const pack = await basePack(run);
    const prepared = prepareFacilitationAiLineage(pack, { expectedRaw: null });
    expect(prepared.status).toBe('written');
    if (prepared.status !== 'written') return;
    const transfer = vi.fn(() => true);
    const result = await transferPreparedFacilitation({
      scenario: scenario(),
      packageValue: pack,
      expectedPreparedRaw: prepared.raw,
      confirmProtected: async () => true,
      transfer,
      resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
    });
    expect(result.status).toBe('confirmation-failed');
    expect(transfer).not.toHaveBeenCalled();
  });

  it('uses the exact unencoded run key and persists only bounded continuity metadata', async () => {
    const run = await coordinate();
    selectCurrent(run);
    const pack = await basePack(run);
    const prepared = prepareFacilitationAiLineage(pack, { expectedRaw: null });
    expect(facilitationAiLineageStorageKey(run.binding.scenarioId, RUN_ID)).toBe(
      `cynario_facilitation_ai_lineage_run_${run.binding.scenarioId}::${RUN_ID}`
    );
    expect(prepared.status).toBe('written');
    if (prepared.status !== 'written') return;
    const persisted = localStorage.getItem(
      facilitationAiLineageStorageKey(run.binding.scenarioId, RUN_ID)
    );
    expect(persisted).toBe(prepared.raw);
    expect(persisted).not.toContain('Help facilitate');
    expect(persisted).not.toContain('Visible content');
    expect(persisted).not.toContain('facilitatorAdvice');
    expect(persisted).not.toContain('provider');
    expect(inspectSerializedFacilitationAiLineage(prepared.raw)).toMatchObject({
      status: 'ok',
      value: {
        format: FACILITATION_AI_LINEAGE_FORMAT,
        status: 'prepared',
        baseDigest: pack.manifest.combinedDigest,
        lastExportedEventSequence: 0,
      },
    });
  });

  it('moves prepared base and sequential parent-bound update through transferred CAS', async () => {
    const firstCoordinate = await coordinate();
    selectCurrent(firstCoordinate);
    const base = await basePack(firstCoordinate);
    const preparedBase = prepareFacilitationAiLineage(base, { expectedRaw: null });
    expect(preparedBase.status).toBe('written');
    if (preparedBase.status !== 'written') return;
    const transferredBase = markFacilitationAiLineageTransferred(preparedBase.raw, TRANSFERRED);
    expect(transferredBase.status).toBe('written');
    if (transferredBase.status !== 'written') return;
    expect(transferredBase.value).toMatchObject({
      status: 'transferred',
      lastUpdateSequence: 0,
      lastUpdateDigest: null,
      lastExportedEventSequence: 0,
    });

    const nextCoordinate = await coordinate(1);
    selectCurrent(nextCoordinate);
    const update = await updatePack(nextCoordinate, base);
    const preparedUpdate = prepareFacilitationAiLineage(update, {
      expectedRaw: transferredBase.raw,
      preparedAt: UPDATED,
    });
    expect(preparedUpdate.status).toBe('written');
    if (preparedUpdate.status !== 'written') return;
    expect(preparedUpdate.value.prepared).toMatchObject({
      kind: 'update',
      updateSequence: 1,
      parentDigest: base.manifest.combinedDigest,
      eventCursor: 1,
    });
    const transferredUpdate = markFacilitationAiLineageTransferred(
      preparedUpdate.raw,
      '2026-09-04T10:03:00.000Z'
    );
    expect(transferredUpdate.status).toBe('written');
    if (transferredUpdate.status !== 'written') return;
    expect(transferredUpdate.value).toMatchObject({
      status: 'transferred',
      lastUpdateSequence: 1,
      lastUpdateDigest: update.manifest.combinedDigest,
      lastExportedEventSequence: 1,
    });
  });

  it('refuses stale CAS tokens and ownership changes without recreating lineage', async () => {
    const run = await coordinate();
    selectCurrent(run);
    const pack = await basePack(run);
    localStorage.setItem(facilitationAiLineageStorageKey(run.binding.scenarioId, RUN_ID), 'newer');
    expect(prepareFacilitationAiLineage(pack, { expectedRaw: null })).toEqual({
      status: 'conflict',
    });
    localStorage.removeItem(facilitationAiLineageStorageKey(run.binding.scenarioId, RUN_ID));

    const changed = prepareFacilitationAiLineage(pack, {
      expectedRaw: null,
      write(key, raw) {
        localStorage.setItem(key, raw);
        localStorage.removeItem(presentationCurrentRunStorageKey(run.binding.scenarioId));
        return true;
      },
    });
    expect(changed).toEqual({ status: 'ownership-lost' });
    expect(
      localStorage.getItem(facilitationAiLineageStorageKey(run.binding.scenarioId, RUN_ID))
    ).toBeNull();
  });

  it('preserves and refuses corrupt and future lineage records', async () => {
    const run = await coordinate();
    selectCurrent(run);
    const key = facilitationAiLineageStorageKey(run.binding.scenarioId, RUN_ID);
    localStorage.setItem(key, '{not-json');
    expect(readFacilitationAiLineage(run.binding.scenarioId, RUN_ID, run.binding)).toEqual({
      status: 'corrupt',
    });
    expect(localStorage.getItem(key)).toBe('{not-json');

    const future = JSON.stringify({ format: 'cynario-facilitation-ai-lineage/2', v: 2 });
    localStorage.setItem(key, future);
    expect(readFacilitationAiLineage(run.binding.scenarioId, RUN_ID, run.binding)).toEqual({
      status: 'refused-version',
    });
    expect(localStorage.getItem(key)).toBe(future);
  });

  it('revalidates exact coordinates and protected disclosure before transfer, then advances lineage only after success', async () => {
    const run = await coordinate();
    selectCurrent(run);
    const pack = await basePack(run);
    const prepared = prepareFacilitationAiLineage(pack, { expectedRaw: null });
    expect(prepared.status).toBe('written');
    if (prepared.status !== 'written') return;
    const transfer = vi.fn(() => true);

    const stale = await transferPreparedFacilitation({
      confirmRunContext: () => true,
      scenario: scenario(),
      packageValue: pack,
      expectedPreparedRaw: prepared.raw,
      transfer,
      resolveCoordinate: async () => ({
        status: 'ok',
        coordinate: { ...run, playRevision: run.playRevision + 1 },
      }),
    });
    expect(stale).toEqual({ status: 'stale-coordinate' });
    expect(transfer).not.toHaveBeenCalled();
    expect(readFacilitationAiLineage(run.binding.scenarioId, RUN_ID, run.binding)).toMatchObject({
      status: 'ok',
      value: { status: 'prepared' },
    });

    const changedDuringGate = vi
      .fn()
      .mockResolvedValueOnce({ status: 'ok', coordinate: run })
      .mockResolvedValueOnce({
        status: 'ok',
        coordinate: { ...run, eventRevision: run.eventRevision + 1 },
      });
    await expect(
      transferPreparedFacilitation({
        confirmRunContext: () => true,
        scenario: scenario(),
        packageValue: pack,
        expectedPreparedRaw: prepared.raw,
        transfer,
        resolveCoordinate: changedDuringGate,
      })
    ).resolves.toEqual({ status: 'stale-coordinate' });
    expect(changedDuringGate).toHaveBeenCalledTimes(2);
    expect(transfer).not.toHaveBeenCalled();

    expect(
      saveScenarioProvenance({
        format: 'scenario-provenance/1',
        classification: 'protected-source',
        scenarioId: run.binding.scenarioId,
        sourceUrl: 'https://protected.example/source.json',
        sourceId: 'source-1',
        revision: 'revision-1',
        originalScenarioId: 'published-1',
        importedAt: CREATED,
        publisher: { status: 'unsigned' },
      })
    ).toBe(true);
    const confirm = vi.fn(async () => true);
    const result = await transferPreparedFacilitation({
      confirmRunContext: () => true,
      scenario: scenario(),
      packageValue: pack,
      expectedPreparedRaw: prepared.raw,
      confirmProtected: confirm,
      transfer,
      transferredAt: TRANSFERRED,
      resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
    });
    expect(result.status).toBe('transferred');
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Copy this protected-source AI facilitation context?',
        confirmLabel: 'Copy facilitation context',
      })
    );
    expect(transfer).toHaveBeenCalledOnce();
    expect(transfer).toHaveBeenCalledWith(pack.copyText);
  });

  it('rechecks provenance immediately before transfer and confirms a newly protected source', async () => {
    const run = await coordinate();
    selectCurrent(run);
    const pack = await basePack(run);
    const prepared = prepareFacilitationAiLineage(pack, { expectedRaw: null });
    expect(prepared.status).toBe('written');
    if (prepared.status !== 'written') return;
    let resolves = 0;
    const resolveCoordinate = vi.fn(async () => {
      resolves += 1;
      if (resolves === 2) {
        expect(
          saveScenarioProvenance({
            format: 'scenario-provenance/1',
            classification: 'protected-source',
            scenarioId: run.binding.scenarioId,
            sourceUrl: 'https://protected.example/source.json',
            sourceId: 'source-1',
            revision: 'revision-1',
            originalScenarioId: 'published-1',
            importedAt: CREATED,
            publisher: { status: 'unsigned' },
          })
        ).toBe(true);
      }
      return { status: 'ok' as const, coordinate: run };
    });
    const confirm = vi.fn(async () => true);
    const transfer = vi.fn(() => true);

    await expect(
      transferPreparedFacilitation({
        confirmRunContext: () => true,
        scenario: scenario(),
        packageValue: pack,
        expectedPreparedRaw: prepared.raw,
        confirmProtected: confirm,
        transfer,
        transferredAt: TRANSFERRED,
        resolveCoordinate,
      })
    ).resolves.toMatchObject({ status: 'transferred' });
    expect(confirm).toHaveBeenCalledOnce();
    expect(resolveCoordinate).toHaveBeenCalledTimes(3);
    expect(transfer).toHaveBeenCalledOnce();
  });

  it('fails closed if provenance becomes corrupt during elevated protected-source confirmation', async () => {
    const run = await coordinate();
    selectCurrent(run);
    const pack = await basePack(run);
    const prepared = prepareFacilitationAiLineage(pack, { expectedRaw: null });
    expect(prepared.status).toBe('written');
    if (prepared.status !== 'written') return;
    let resolves = 0;
    const resolveCoordinate = vi.fn(async () => {
      resolves += 1;
      if (resolves === 2) {
        expect(
          saveScenarioProvenance({
            format: 'scenario-provenance/1',
            classification: 'protected-source',
            scenarioId: run.binding.scenarioId,
            sourceUrl: 'https://protected.example/source.json',
            sourceId: 'source-1',
            revision: 'revision-1',
            originalScenarioId: 'published-1',
            importedAt: CREATED,
            publisher: { status: 'unsigned' },
          })
        ).toBe(true);
      }
      return { status: 'ok' as const, coordinate: run };
    });
    const confirm = vi.fn(async () => {
      localStorage.setItem(`cynario_scenario_provenance_${run.binding.scenarioId}`, '{not-json');
      return true;
    });
    const transfer = vi.fn(() => true);

    await expect(
      transferPreparedFacilitation({
        confirmRunContext: () => true,
        scenario: scenario(),
        packageValue: pack,
        expectedPreparedRaw: prepared.raw,
        confirmProtected: confirm,
        transfer,
        transferredAt: TRANSFERRED,
        resolveCoordinate,
      })
    ).resolves.toEqual({ status: 'provenance-check-failed' });
    expect(confirm).toHaveBeenCalledOnce();
    expect(resolveCoordinate).toHaveBeenCalledTimes(3);
    expect(transfer).not.toHaveBeenCalled();
    expect(readFacilitationAiLineage(run.binding.scenarioId, RUN_ID, run.binding)).toMatchObject({
      status: 'ok',
      value: { status: 'prepared' },
    });
  });

  it('does not consume prepared coordinates when transfer fails or is cancelled', async () => {
    const run = await coordinate();
    selectCurrent(run);
    const pack = await basePack(run);
    const prepared = prepareFacilitationAiLineage(pack, { expectedRaw: null });
    expect(prepared.status).toBe('written');
    if (prepared.status !== 'written') return;

    await expect(
      transferPreparedFacilitation({
        confirmRunContext: () => true,
        scenario: scenario(),
        packageValue: pack,
        expectedPreparedRaw: prepared.raw,
        transfer: () => false,
        resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
      })
    ).resolves.toEqual({ status: 'transfer-failed' });
    expect(
      localStorage.getItem(facilitationAiLineageStorageKey(run.binding.scenarioId, RUN_ID))
    ).toBe(prepared.raw);

    expect(
      saveScenarioProvenance({
        format: 'scenario-provenance/1',
        classification: 'protected-source',
        scenarioId: run.binding.scenarioId,
        sourceUrl: 'https://protected.example/source.json',
        sourceId: 'source-1',
        revision: 'revision-1',
        originalScenarioId: 'published-1',
        importedAt: CREATED,
        publisher: { status: 'unsigned' },
      })
    ).toBe(true);
    const transfer = vi.fn(() => true);
    await expect(
      transferPreparedFacilitation({
        confirmRunContext: () => true,
        scenario: scenario(),
        packageValue: pack,
        expectedPreparedRaw: prepared.raw,
        confirmProtected: async () => false,
        transfer,
        resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
      })
    ).resolves.toEqual({ status: 'cancelled' });
    expect(transfer).not.toHaveBeenCalled();
    expect(
      localStorage.getItem(facilitationAiLineageStorageKey(run.binding.scenarioId, RUN_ID))
    ).toBe(prepared.raw);
  });

  it('clears only exact Scenario lineage keys without prefix collisions', async () => {
    const run = await coordinate();
    const key = facilitationAiLineageStorageKey(run.binding.scenarioId, RUN_ID);
    const otherRun = facilitationAiLineageStorageKey(run.binding.scenarioId, OTHER_RUN_ID);
    const prefixCollision = facilitationAiLineageStorageKey(
      `${run.binding.scenarioId}-other`,
      RUN_ID
    );
    localStorage.setItem(key, 'one');
    localStorage.setItem(otherRun, 'two');
    localStorage.setItem(prefixCollision, 'three');
    expect(clearFacilitationAiLineageForScenario(run.binding.scenarioId)).toBe(2);
    expect(localStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem(otherRun)).toBeNull();
    expect(localStorage.getItem(prefixCollision)).toBe('three');
  });

  it('declares the frozen package format without provider or network integration', async () => {
    const run = await coordinate();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const pack = await basePack(run);
    expect(pack.format).toBe(FACILITATION_PACK_FORMAT);
    expect(pack.manifest.disclosure.network).toBe('none');
    expect(pack.manifest.disclosure.providerAccess).toBe('none');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
