/**
 * Persistence honesty tests (silent-persistence failure class).
 *
 * localStorage writes can FAIL (quota exceeded is the classic case) and a
 * naked `setItem` throw inside a debounced autosave silently stops persisting
 * edits. These tests pin the contract: every write reports success/failure
 * instead of throwing or lying, and deleting a scenario also deletes its
 * persisted playthrough log (no orphans).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  saveScenario,
  deleteScenario,
  createScenario,
  duplicateScenario,
  getScenario,
  getScenarios,
} from './storage';
import { safeSetItem } from './safeStorage';
import { startSession, saveLog, loadLog } from './runtime/playLog';
import {
  createPresentationRun,
  presentationRunBinding,
  presentationRunIndexStorageKey,
  presentationRunStorageKey,
} from './presentation/presentationEventLog';
import {
  createFacilitatedPresentationRun,
  facilitatedPlayStorageKey,
  presentationCurrentRunStorageKey,
  presentationTimerStorageKey,
} from './presentation/presenterSession';
import { presentationModeStateStorageKey } from './presentation/presenterModeState';
import {
  issueParticipantLaunchTicket,
  presenterLaunchTicketStorageKey,
} from './presentation/presenterLaunch';
import { facilitationAiLineageStorageKey } from './presentation/presentationRunLifecycle';
import { createScenarioOrigin, getScenarioOrigin, saveScenarioOrigin } from './scenarioOrigin';
import {
  createScenarioImportRevision,
  getScenarioImportRevision,
  saveScenarioImportRevision,
} from './scenarioImportRevision';
import { selectPlainSavedScenario } from './savedScenarioSelection';

function quotaError(): DOMException {
  return new DOMException('exceeded the quota', 'QuotaExceededError');
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('safeSetItem — the shared write guard', () => {
  it('returns true and writes on success', () => {
    expect(safeSetItem('k', 'v')).toBe(true);
    expect(localStorage.getItem('k')).toBe('v');
  });

  it('returns false (never throws) when the write fails with quota exceeded', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw quotaError();
    });
    expect(safeSetItem('k', 'v')).toBe(false);
    expect(warn).toHaveBeenCalled(); // the failure is logged, not swallowed
  });
});

describe('saveScenario — reports persistence honestly', () => {
  it('persisted:true on a successful save, and the scenario is readable back', () => {
    const scenario = createScenario('Quota Test');
    const res = saveScenario(scenario);
    expect(res.persisted).toBe(true);
    expect(getScenario(scenario.id)?.meta.title).toBe('Quota Test');
  });

  it('persisted:false (no throw) when localStorage is full', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw quotaError();
    });
    const scenario = createScenario('Full Disk');
    const res = saveScenario(scenario);
    expect(res.persisted).toBe(false);
    // The returned scenario is still usable in memory (timestamp stamped).
    expect(res.scenario.meta.title).toBe('Full Disk');
  });
});

describe('deleteScenario — no orphaned runtime histories', () => {
  it('removes the scenario AND its persisted play log', () => {
    const scenario = createScenario('To Delete');
    expect(saveScenario(scenario).persisted).toBe(true);

    // Record + persist a playthrough log for it.
    const session = startSession(scenario, { seed: 42 });
    expect(saveLog(session.log)).toBe(true);
    expect(loadLog(scenario.id)).not.toBeNull();

    expect(deleteScenario(scenario.id)).toBe(true);
    expect(getScenario(scenario.id)).toBeUndefined();
    expect(loadLog(scenario.id)).toBeNull(); // log cleaned up, not orphaned
  });

  it('prefix-clears presentation runs even when their run index is corrupt', async () => {
    const scenario = createScenario('Presentation history delete');
    expect(saveScenario(scenario).persisted).toBe(true);
    const indexedRun = '11111111-1111-4111-8111-111111111111';
    const orphanRun = '22222222-2222-4222-8222-222222222222';
    expect((await createPresentationRun(scenario, { runId: indexedRun })).status).toBe('created');
    localStorage.setItem(presentationRunStorageKey(scenario.id, orphanRun), '{future-or-corrupt');
    localStorage.setItem(presentationRunIndexStorageKey(scenario.id), '{corrupt');

    expect(deleteScenario(scenario.id)).toBe(true);
    expect(localStorage.getItem(presentationRunStorageKey(scenario.id, indexedRun))).toBeNull();
    expect(localStorage.getItem(presentationRunStorageKey(scenario.id, orphanRun))).toBeNull();
    expect(localStorage.getItem(presentationRunIndexStorageKey(scenario.id))).toBeNull();
  });

  it('clears presenter pointer/play/timer/Mode/tickets only after a successful library delete', async () => {
    const saved = saveScenario(createScenario('Presenter sidecars delete')).scenario;
    const runId = '33333333-3333-4333-8333-333333333333';
    const created = await createFacilitatedPresentationRun(saved, { runId });
    if (created.status !== 'created') throw new Error(created.status);
    const ticket = issueParticipantLaunchTicket({
      scenarioId: saved.id,
      runId,
      binding: await presentationRunBinding(saved),
      expectedOrigin: 'https://cynar.io',
    });
    if (ticket.status !== 'issued') throw new Error(ticket.status);
    const lineageKey = facilitationAiLineageStorageKey(saved.id, runId);
    const collidingScenarioLineageKey = facilitationAiLineageStorageKey(
      `${saved.id}::other`,
      runId
    );
    localStorage.setItem(lineageKey, '{preserved-until-library-delete');
    localStorage.setItem(collidingScenarioLineageKey, 'other-scenario-lineage');
    localStorage.setItem(`cynario_playlog_${saved.id}`, 'ordinary-play');

    const indexWrite = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw quotaError();
    });
    expect(deleteScenario(saved.id)).toBe(false);
    indexWrite.mockRestore();
    expect(localStorage.getItem(presentationCurrentRunStorageKey(saved.id))).not.toBeNull();
    expect(localStorage.getItem(facilitatedPlayStorageKey(saved.id, runId))).not.toBeNull();
    expect(localStorage.getItem(presentationTimerStorageKey(saved.id, runId))).not.toBeNull();
    expect(localStorage.getItem(presentationModeStateStorageKey(saved.id, runId))).not.toBeNull();
    expect(
      localStorage.getItem(presenterLaunchTicketStorageKey(saved.id, ticket.ticketId))
    ).not.toBeNull();
    expect(localStorage.getItem(lineageKey)).toBe('{preserved-until-library-delete');
    expect(localStorage.getItem(collidingScenarioLineageKey)).toBe('other-scenario-lineage');
    expect(localStorage.getItem(`cynario_playlog_${saved.id}`)).toBe('ordinary-play');

    expect(deleteScenario(saved.id)).toBe(true);
    expect(localStorage.getItem(presentationCurrentRunStorageKey(saved.id))).toBeNull();
    expect(localStorage.getItem(facilitatedPlayStorageKey(saved.id, runId))).toBeNull();
    expect(localStorage.getItem(presentationTimerStorageKey(saved.id, runId))).toBeNull();
    expect(localStorage.getItem(presentationModeStateStorageKey(saved.id, runId))).toBeNull();
    expect(
      localStorage.getItem(presenterLaunchTicketStorageKey(saved.id, ticket.ticketId))
    ).toBeNull();
    expect(localStorage.getItem(lineageKey)).toBeNull();
    expect(localStorage.getItem(collidingScenarioLineageKey)).toBe('other-scenario-lineage');
    expect(localStorage.getItem(`cynario_playlog_${saved.id}`)).toBeNull();
  });
});

describe('getScenarios — a corrupted store never crashes startup (fail safe)', () => {
  it('skips an entry whose nodes is not an array; the rest of the library still loads', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const good = createScenario('Still Loads');
    localStorage.setItem(
      'cynario_scenarios',
      JSON.stringify([{ id: 'corrupt', version: '2.0', nodes: 'not-an-array', edges: [] }, good])
    );
    const list = getScenarios(); // would previously throw inside coerceSceneModes
    expect(list.map((s) => s.id)).toEqual([good.id]);
  });

  it('returns an empty library when the store is not valid JSON', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    localStorage.setItem('cynario_scenarios', '{not json');
    expect(getScenarios()).toEqual([]);
  });

  it('returns an empty library when the store is not an array', () => {
    localStorage.setItem('cynario_scenarios', JSON.stringify({ id: 'lone-object' }));
    expect(getScenarios()).toEqual([]);
  });

  it('skips an entry whose migration throws (null node / node without data)', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const good = createScenario('Survives Migration Throw');
    localStorage.setItem(
      'cynario_scenarios',
      JSON.stringify([
        { id: 'null-node', version: '2.0', nodes: [null], edges: [] },
        { id: 'no-data', version: '2.0', nodes: [{ id: 'n' }], edges: [] },
        good,
      ])
    );
    const list = getScenarios(); // would previously throw inside coerceSceneModes
    expect(list.map((s) => s.id)).toEqual([good.id]);
  });
});

// ── per-scenario key layout ──────────────────────────────────────────────────
// The library is stored as one key per scenario (`cynario_scenario_<id>`) plus
// an ordered index (`cynario_scenario_index`), instead of one monolithic array.

describe('per-scenario key layout', () => {
  it('saveScenario writes its own key + registers it in the index', () => {
    const s = createScenario('One');
    expect(saveScenario(s).persisted).toBe(true);
    // Body lives under the per-scenario key…
    const raw = localStorage.getItem(`cynario_scenario_${s.id}`);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw!).id).toBe(s.id);
    // …and the id is registered in the ordered index.
    expect(JSON.parse(localStorage.getItem('cynario_scenario_index')!)).toEqual([s.id]);
  });

  it('deleteScenario removes only that key and drops it from the index', () => {
    const a = createScenario('A');
    const b = createScenario('B');
    saveScenario(a);
    saveScenario(b);

    expect(deleteScenario(a.id)).toBe(true);
    expect(localStorage.getItem(`cynario_scenario_${a.id}`)).toBeNull();
    expect(localStorage.getItem(`cynario_scenario_${b.id}`)).not.toBeNull();
    expect(JSON.parse(localStorage.getItem('cynario_scenario_index')!)).toEqual([b.id]);
    expect(getScenarios().map((s) => s.id)).toEqual([b.id]);
  });

  it('getScenario reads exactly ONE per-scenario key (no whole-library parse)', () => {
    const a = createScenario('A');
    const b = createScenario('B');
    saveScenario(a);
    saveScenario(b);

    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    getScenario(b.id);
    // The legacy key was already migrated away, so the only scenario-body key
    // touched is b's — a's body is never read.
    const bodyReads = getItem.mock.calls
      .map((c) => c[0])
      .filter(
        (k) =>
          typeof k === 'string' &&
          k.startsWith('cynario_scenario_') &&
          k !== 'cynario_scenario_index'
      );
    expect(bodyReads).toContain(`cynario_scenario_${b.id}`);
    expect(bodyReads).not.toContain(`cynario_scenario_${a.id}`);
  });

  it('preserves insertion order across saves and reloads', () => {
    const ids = ['First', 'Second', 'Third'].map((t) => {
      const s = createScenario(t);
      saveScenario(s);
      return s.id;
    });
    expect(getScenarios().map((s) => s.id)).toEqual(ids);
    // Re-saving (update) must not reorder the library.
    const middle = getScenario(ids[1])!;
    saveScenario(middle);
    expect(getScenarios().map((s) => s.id)).toEqual(ids);
  });

  it('updating an existing scenario rewrites ONLY its own key (not the index, not siblings)', () => {
    const a = createScenario('A');
    const b = createScenario('B');
    saveScenario(a);
    saveScenario(b);

    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const reloaded = getScenario(a.id)!;
    reloaded.meta.title = 'A renamed';
    saveScenario(reloaded);

    const keysWritten = setItem.mock.calls.map((c) => c[0]);
    expect(keysWritten).toEqual([`cynario_scenario_${a.id}`]); // b's key + the index untouched
    expect(getScenario(a.id)?.meta.title).toBe('A renamed');
    expect(getScenario(b.id)?.meta.title).toBe('B');
  });

  it('rejects a body stored under the wrong key so it cannot mask a usable saved copy', () => {
    const misplaced = { ...createScenario('Misplaced'), id: 'missing' };
    const usable = { ...createScenario('Usable'), id: 'usable' };
    localStorage.setItem('cynario_scenario_wrong-key', JSON.stringify(misplaced));
    localStorage.setItem('cynario_scenario_usable', JSON.stringify(usable));
    localStorage.setItem('cynario_scenario_index', JSON.stringify(['wrong-key', 'usable']));

    expect(
      saveScenarioOrigin(
        createScenarioOrigin({
          scenarioId: 'missing',
          sourceId: 'runtime-source',
          entryId: 'entry-one',
          relationship: 'saved-copy',
          importedAt: '2026-08-04T00:00:00.000Z',
        })
      )
    ).toBe(true);
    expect(
      saveScenarioOrigin(
        createScenarioOrigin({
          scenarioId: 'usable',
          sourceId: 'runtime-source',
          entryId: 'entry-one',
          relationship: 'saved-copy',
          importedAt: '2026-08-03T00:00:00.000Z',
        })
      )
    ).toBe(true);

    expect(
      selectPlainSavedScenario({
        scenarios: getScenarios(),
        sourceId: 'runtime-source',
        entryId: 'entry-one',
      })?.scenario.id
    ).toBe('usable');
    expect(getScenario('missing')).toBeUndefined();
  });
});

// Marketplace origin is a lifecycle sidecar, not editable Scenario content and
// not the protected-source provenance classification.
describe('Marketplace origin lifecycle', () => {
  it('deleting a Scenario removes its Marketplace origin sidecar', () => {
    const scenario = saveScenario(createScenario('Origin delete')).scenario;
    saveScenarioOrigin(
      createScenarioOrigin({
        scenarioId: scenario.id,
        sourceId: 'examples',
        entryId: 'origin-delete',
        relationship: 'saved-copy',
      })
    );

    expect(deleteScenario(scenario.id)).toBe(true);
    expect(getScenarioOrigin(scenario.id)).toBeNull();
  });

  it('deleting a Scenario removes its import-revision companion', () => {
    const scenario = saveScenario(createScenario('Revision delete')).scenario;
    saveScenarioOrigin(
      createScenarioOrigin({
        scenarioId: scenario.id,
        sourceId: 'org-source',
        entryId: 'revision-delete',
        relationship: 'saved-copy',
      })
    );
    saveScenarioImportRevision(
      createScenarioImportRevision({
        scenarioId: scenario.id,
        sourceId: 'publisher-source',
        revision: 'opaque-r1',
      })
    );

    expect(deleteScenario(scenario.id)).toBe(true);
    expect(getScenarioImportRevision(scenario.id)).toBeNull();
  });

  it('duplicating a Marketplace copy creates explicit fork lineage', () => {
    const scenario = saveScenario(createScenario('Origin duplicate')).scenario;
    saveScenarioOrigin(
      createScenarioOrigin({
        scenarioId: scenario.id,
        sourceId: 'org-source',
        entryId: 'entry-9',
        relationship: 'saved-copy',
      })
    );

    saveScenarioImportRevision(
      createScenarioImportRevision({
        scenarioId: scenario.id,
        sourceId: 'publisher-source',
        revision: 'opaque-r9',
      })
    );

    const duplicate = duplicateScenario(scenario);
    expect(getScenarioOrigin(duplicate.id)).toMatchObject({
      sourceId: 'org-source',
      entryId: 'entry-9',
      relationship: 'fork',
      derivedFromScenarioId: scenario.id,
    });
    expect(getScenarioImportRevision(duplicate.id)).toMatchObject({
      scenarioId: duplicate.id,
      originSourceId: 'org-source',
      originEntryId: 'entry-9',
      publisherSourceId: 'publisher-source',
      publisherRevision: 'opaque-r9',
    });
  });

  it('rolls back the duplicate and its fork origin when revision lineage cannot persist', () => {
    const scenario = saveScenario(createScenario('Revision failure')).scenario;
    saveScenarioOrigin(
      createScenarioOrigin({
        scenarioId: scenario.id,
        sourceId: 'org-source',
        entryId: 'entry-revision-failure',
        relationship: 'saved-copy',
      })
    );
    saveScenarioImportRevision(
      createScenarioImportRevision({
        scenarioId: scenario.id,
        sourceId: 'publisher-source',
        revision: 'opaque-r1',
      })
    );
    const nativeSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (String(key).startsWith('cynario_scenario_import_revision_')) {
        throw quotaError();
      }
      return nativeSetItem.call(this, key, value);
    });

    expect(() => duplicateScenario(scenario)).toThrow(/revision lineage/);
    expect(getScenarios().map((item) => item.id)).toEqual([scenario.id]);
    const forkOriginKeys = Array.from({ length: localStorage.length }, (_, index) =>
      localStorage.key(index)
    ).filter((key) => key?.startsWith('cynario_scenario_origin_') && !key.endsWith(scenario.id));
    expect(forkOriginKeys).toEqual([]);
  });

  it('rolls back every duplicate artifact when reading companion lineage throws', () => {
    const scenario = saveScenario(createScenario('Revision read failure')).scenario;
    saveScenarioOrigin(
      createScenarioOrigin({
        scenarioId: scenario.id,
        sourceId: 'org-source',
        entryId: 'entry-revision-read-failure',
        relationship: 'saved-copy',
      })
    );
    saveScenarioImportRevision(
      createScenarioImportRevision({
        scenarioId: scenario.id,
        sourceId: 'publisher-source',
        revision: 'opaque-r1',
      })
    );

    const nativeSetItem = Storage.prototype.setItem;
    let destinationId: string | undefined;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      const storageKey = String(key);
      if (
        storageKey.startsWith('cynario_scenario_') &&
        storageKey !== 'cynario_scenario_index' &&
        !storageKey.startsWith('cynario_scenario_origin_') &&
        !storageKey.startsWith('cynario_scenario_import_revision_') &&
        !storageKey.startsWith('cynario_scenario_provenance_')
      ) {
        const id = storageKey.slice('cynario_scenario_'.length);
        if (id !== scenario.id) destinationId = id;
      }
      return nativeSetItem.call(this, key, value);
    });

    const nativeGetItem = Storage.prototype.getItem;
    let companionReadFailed = false;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string
    ) {
      if (key === `cynario_scenario_import_revision_${scenario.id}` && !companionReadFailed) {
        companionReadFailed = true;
        throw new DOMException('storage unavailable', 'SecurityError');
      }
      return nativeGetItem.call(this, key);
    });

    expect(() => duplicateScenario(scenario)).toThrow(/revision lineage/);
    expect(destinationId).toBeDefined();
    expect(getScenario(destinationId!)).toBeUndefined();
    expect(localStorage.getItem(`cynario_scenario_origin_${destinationId}`)).toBeNull();
    expect(localStorage.getItem(`cynario_scenario_import_revision_${destinationId}`)).toBeNull();
    expect(localStorage.getItem(`cynario_scenario_provenance_${destinationId}`)).toBeNull();
    expect(getScenarios().map((item) => item.id)).toEqual([scenario.id]);
  });

  it('rolls back the duplicate when fork lineage cannot persist', () => {
    const scenario = saveScenario(createScenario('Origin failure')).scenario;
    saveScenarioOrigin(
      createScenarioOrigin({
        scenarioId: scenario.id,
        sourceId: 'org-source',
        entryId: 'entry-failure',
        relationship: 'saved-copy',
      })
    );
    const nativeSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (String(key).startsWith('cynario_scenario_origin_')) {
        throw quotaError();
      }
      return nativeSetItem.call(this, key, value);
    });

    expect(() => duplicateScenario(scenario)).toThrow(/fork lineage/);
    expect(getScenarios().map((item) => item.id)).toEqual([scenario.id]);
  });
});
