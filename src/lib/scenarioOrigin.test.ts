import { beforeEach, describe, expect, it } from 'vitest';
import {
  copyScenarioOriginAsFork,
  createScenarioOrigin,
  findSavedScenarioOrigin,
  getScenarioOrigin,
  saveScenarioOrigin,
  validateScenarioOrigin,
} from './scenarioOrigin';

describe('Marketplace Scenario origin sidecars', () => {
  beforeEach(() => localStorage.clear());

  it('stores the exact source + entry coordinate separately from Scenario JSON', () => {
    const origin = createScenarioOrigin({
      scenarioId: 'local-copy',
      sourceId: 'org/source:alpha',
      entryId: 'entry/version-7',
      relationship: 'saved-copy',
      importedAt: '2026-07-26T12:00:00.000Z',
    });

    expect(saveScenarioOrigin(origin)).toBe(true);
    expect(getScenarioOrigin('local-copy')).toEqual(origin);
    expect(findSavedScenarioOrigin('org/source:alpha', 'entry/version-7')).toEqual(origin);
    expect(findSavedScenarioOrigin('org/source:alpha', 'entry/version-8')).toBeNull();
  });

  it('does not infer or backfill origin for historical scenarios', () => {
    localStorage.setItem('cynario_scenario_historical', JSON.stringify({ id: 'historical' }));
    expect(getScenarioOrigin('historical')).toBeNull();
    expect(findSavedScenarioOrigin('examples', 'historical')).toBeNull();
  });

  it('fails closed and removes corrupt, unsupported, or key-mismatched sidecars', () => {
    const valid = createScenarioOrigin({
      scenarioId: 'record-id',
      sourceId: 'examples',
      entryId: 'entry-1',
      relationship: 'saved-copy',
    });

    for (const invalid of [
      { ...valid, password: 'secret' },
      { ...valid, relationship: 'mirror' },
      { ...valid, importedAt: 'not-a-date' },
      { ...valid, scenarioId: 'different-id' },
    ]) {
      localStorage.setItem('cynario_scenario_origin_record-id', JSON.stringify(invalid));
      expect(getScenarioOrigin('record-id')).toBeNull();
      expect(localStorage.getItem('cynario_scenario_origin_record-id')).toBeNull();
    }
  });

  it('rejects malformed writes instead of persisting partial lineage', () => {
    expect(saveScenarioOrigin({ format: 'scenario-origin/1' })).toBe(false);
    expect(() =>
      validateScenarioOrigin({
        ...createScenarioOrigin({
          scenarioId: 'same',
          sourceId: 'examples',
          entryId: 'entry-1',
          relationship: 'fork',
        }),
        derivedFromScenarioId: 'same',
      })
    ).toThrow(/derive from itself/);
  });

  it('uses active equivalent IDs without rewriting history and selects deterministically', () => {
    const legacy = createScenarioOrigin({
      scenarioId: 'legacy-copy',
      sourceId: 'deploy-0',
      entryId: 'entry-1',
      relationship: 'saved-copy',
      importedAt: '2026-08-02T12:00:00.000Z',
    });
    saveScenarioOrigin(legacy);

    expect(findSavedScenarioOrigin('deploy-acme', 'entry-1', ['deploy-0'])).toEqual(legacy);
    expect(getScenarioOrigin('legacy-copy')).toEqual(legacy);

    const second = createScenarioOrigin({
      scenarioId: 'second-copy',
      sourceId: 'src-user',
      entryId: 'entry-1',
      relationship: 'saved-copy',
      importedAt: '2026-08-03T12:00:00.000Z',
    });
    saveScenarioOrigin(second);
    expect(findSavedScenarioOrigin('deploy-acme', 'entry-1', ['deploy-0', 'src-user'])).toEqual(
      second
    );

    const exact = createScenarioOrigin({
      scenarioId: 'exact-copy',
      sourceId: 'deploy-acme',
      entryId: 'entry-1',
      relationship: 'saved-copy',
      importedAt: '2026-08-03T12:00:00.000Z',
    });
    saveScenarioOrigin(exact);
    expect(findSavedScenarioOrigin('deploy-acme', 'entry-1', ['deploy-0', 'src-user'])).toEqual(
      exact
    );
  });

  it('keeps forks fresh and excludes them from reusable Add / Play lookup', () => {
    const source = createScenarioOrigin({
      scenarioId: 'saved',
      sourceId: 'examples',
      entryId: 'entry-1',
      relationship: 'saved-copy',
    });
    saveScenarioOrigin(source);

    expect(copyScenarioOriginAsFork('saved', 'forked')).toBe(true);
    expect(getScenarioOrigin('forked')).toMatchObject({
      sourceId: 'examples',
      entryId: 'entry-1',
      relationship: 'fork',
      derivedFromScenarioId: 'saved',
    });
    expect(findSavedScenarioOrigin('examples', 'entry-1')?.scenarioId).toBe('saved');
  });
});
