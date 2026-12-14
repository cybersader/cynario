import { beforeEach, describe, expect, it } from 'vitest';
import {
  copyScenarioImportRevision,
  createScenarioImportRevision,
  getScenarioImportRevision,
  removeScenarioImportRevision,
  saveScenarioImportRevision,
  validateScenarioImportRevision,
} from './scenarioImportRevision';
import {
  copyScenarioOriginAsFork,
  createScenarioOrigin,
  getScenarioOrigin,
  saveScenarioOrigin,
} from './scenarioOrigin';

function saveDirectOrigin(scenarioId = 'local-copy') {
  const origin = createScenarioOrigin({
    scenarioId,
    sourceId: 'source/runtime',
    entryId: 'entry/one',
    relationship: 'saved-copy',
    importedAt: '2026-08-03T12:00:00.000Z',
  });
  expect(saveScenarioOrigin(origin)).toBe(true);
  return origin;
}

beforeEach(() => localStorage.clear());

describe('Scenario import revision companions', () => {
  it('stores only the exact v1 shape and preserves opaque publisher labels byte-for-byte', () => {
    saveDirectOrigin();
    const record = createScenarioImportRevision({
      scenarioId: 'local-copy',
      sourceId: 'publisher/source:α',
      revision: 'release 7+candidate',
    });

    expect(saveScenarioImportRevision(record)).toBe(true);
    expect(getScenarioImportRevision('local-copy')).toEqual(record);
    expect(
      JSON.parse(localStorage.getItem('cynario_scenario_import_revision_local-copy')!)
    ).toEqual({
      format: 'scenario-import-revision/1',
      classification: 'marketplace-import-revision',
      scenarioId: 'local-copy',
      originSourceId: 'source/runtime',
      originEntryId: 'entry/one',
      publisherSourceId: 'publisher/source:α',
      publisherRevision: 'release 7+candidate',
    });
  });

  it('requires an existing direct saved-copy origin and never infers or backfills one', () => {
    expect(() =>
      createScenarioImportRevision({ scenarioId: 'missing', sourceId: 'publisher', revision: 'r1' })
    ).toThrow(/saved-copy origin/);
    expect(saveScenarioImportRevision({ format: 'scenario-import-revision/1' })).toBe(false);
    expect(getScenarioOrigin('missing')).toBeNull();
  });

  it.each([
    ['unknown field', { extra: true }],
    ['unsupported format', { format: 'scenario-import-revision/2' }],
    ['wrong classification', { classification: 'protected-source' }],
    ['empty publisher source', { publisherSourceId: '   ' }],
    ['format character', { publisherRevision: 'r‮1' }],
    ['oversized publisher revision', { publisherRevision: 'r'.repeat(257) }],
  ])('rejects hostile exact-record input: %s', (_label, patch) => {
    saveDirectOrigin();
    const valid = createScenarioImportRevision({
      scenarioId: 'local-copy',
      sourceId: 'publisher',
      revision: 'r1',
    });
    expect(() => validateScenarioImportRevision({ ...valid, ...patch })).toThrow();
  });

  it('discards only corrupt, key-mismatched, orphaned, or coordinate-mismatched companions', () => {
    const origin = saveDirectOrigin();
    const valid = createScenarioImportRevision({
      scenarioId: origin.scenarioId,
      sourceId: 'publisher',
      revision: 'r1',
    });

    for (const invalid of [
      { ...valid, scenarioId: 'other-id' },
      { ...valid, originSourceId: 'other-source' },
      { ...valid, originEntryId: 'other-entry' },
    ]) {
      localStorage.setItem('cynario_scenario_import_revision_local-copy', JSON.stringify(invalid));
      expect(getScenarioImportRevision('local-copy')).toBeNull();
      expect(localStorage.getItem('cynario_scenario_import_revision_local-copy')).toBeNull();
      expect(getScenarioOrigin('local-copy')).toEqual(origin);
    }

    expect(saveScenarioImportRevision(valid)).toBe(true);
    localStorage.removeItem('cynario_scenario_origin_local-copy');
    expect(getScenarioImportRevision('local-copy')).toBeNull();
    expect(localStorage.getItem('cynario_scenario_import_revision_local-copy')).toBeNull();
  });

  it('fails closed for invalid requested IDs and removes idempotently', () => {
    expect(getScenarioImportRevision('bad\nid')).toBeNull();
    removeScenarioImportRevision('bad\nid');
    removeScenarioImportRevision('missing');
  });

  it('copies valid lineage only after a coordinate-matching destination fork exists', () => {
    saveDirectOrigin('source-local');
    const revision = createScenarioImportRevision({
      scenarioId: 'source-local',
      sourceId: 'publisher',
      revision: 'r1',
    });
    expect(saveScenarioImportRevision(revision)).toBe(true);

    expect(copyScenarioImportRevision('source-local', 'fork-local')).toBe(false);
    expect(copyScenarioOriginAsFork('source-local', 'fork-local')).toBe(true);
    expect(copyScenarioImportRevision('source-local', 'fork-local')).toBe(true);
    expect(getScenarioImportRevision('fork-local')).toEqual({
      ...revision,
      scenarioId: 'fork-local',
    });
    expect(getScenarioOrigin('fork-local')?.relationship).toBe('fork');
  });

  it('refuses to create or overwrite lineage on same-coordinate forks of another saved copy', () => {
    saveDirectOrigin('copy-a');
    const revisionA = createScenarioImportRevision({
      scenarioId: 'copy-a',
      sourceId: 'publisher',
      revision: 'r1',
    });
    expect(saveScenarioImportRevision(revisionA)).toBe(true);

    saveDirectOrigin('copy-b');
    const revisionB = createScenarioImportRevision({
      scenarioId: 'copy-b',
      sourceId: 'publisher',
      revision: 'r2',
    });
    expect(saveScenarioImportRevision(revisionB)).toBe(true);

    expect(copyScenarioOriginAsFork('copy-b', 'empty-fork-of-b')).toBe(true);
    expect(copyScenarioImportRevision('copy-a', 'empty-fork-of-b')).toBe(false);
    expect(getScenarioImportRevision('empty-fork-of-b')).toBeNull();

    expect(copyScenarioOriginAsFork('copy-b', 'lineaged-fork-of-b')).toBe(true);
    expect(copyScenarioImportRevision('copy-b', 'lineaged-fork-of-b')).toBe(true);
    expect(copyScenarioImportRevision('copy-a', 'lineaged-fork-of-b')).toBe(false);
    expect(getScenarioImportRevision('lineaged-fork-of-b')).toEqual({
      ...revisionB,
      scenarioId: 'lineaged-fork-of-b',
    });
  });
});
