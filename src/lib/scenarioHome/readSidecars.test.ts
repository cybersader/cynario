import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createScenarioImportRevision,
  saveScenarioImportRevision,
} from '@/lib/scenarioImportRevision';
import { createScenarioOrigin, saveScenarioOrigin } from '@/lib/scenarioOrigin';
import { saveScenarioProvenance, type ProtectedScenarioProvenance } from '@/lib/scenarioProvenance';
import { readSidecars } from './readSidecars';

const scenarioId = 'sidecar-home';

function protectedRecord(): ProtectedScenarioProvenance {
  return {
    format: 'scenario-provenance/1',
    classification: 'protected-source',
    scenarioId,
    sourceUrl: 'https://protected.example/index.json',
    sourceId: 'protected-source',
    revision: 'r7',
    originalScenarioId: 'published-id',
    importedAt: '2026-08-24T12:00:00.000Z',
    publisher: { status: 'unsigned' },
  };
}

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('Scenario Home sidecar readers', () => {
  it('keeps Marketplace lineage and protected handling as separate facts', () => {
    const origin = createScenarioOrigin({
      scenarioId,
      sourceId: 'market/source',
      entryId: 'entry-1',
      relationship: 'saved-copy',
      importedAt: '2026-08-24T11:00:00.000Z',
    });
    expect(saveScenarioOrigin(origin)).toBe(true);
    const revision = createScenarioImportRevision({
      scenarioId,
      sourceId: 'publisher/source',
      revision: 'release-4',
    });
    expect(saveScenarioImportRevision(revision)).toBe(true);
    expect(saveScenarioProvenance(protectedRecord())).toBe(true);

    expect(readSidecars(scenarioId)).toEqual({
      marketplaceOrigin: { status: 'ready', value: origin },
      marketplaceImportRevision: { status: 'ready', value: revision },
      protectedProvenance: { status: 'ready', value: protectedRecord() },
    });
  });

  it('reports each provider independently and performs no network check', () => {
    expect(saveScenarioProvenance(protectedRecord())).toBe(true);
    const originalGetItem = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string
    ) {
      if (key === `cynario_scenario_origin_${scenarioId}`) throw new Error('origin unavailable');
      return originalGetItem.call(this, key);
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    expect(readSidecars(scenarioId)).toEqual({
      marketplaceOrigin: { status: 'unavailable' },
      marketplaceImportRevision: { status: 'missing' },
      protectedProvenance: { status: 'ready', value: protectedRecord() },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
