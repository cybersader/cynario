import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScenario, getScenario, readScenarioEntry, saveScenario } from './storage';

const INDEX_KEY = 'cynario_scenario_index';
const LEGACY_KEY = 'cynario_scenarios';
const scenarioKey = (id: string) => `cynario_scenario_${id}`;

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('readScenarioEntry', () => {
  it('distinguishes a ready Scenario from a missing one', () => {
    const scenario = saveScenario(createScenario('Ready')).scenario;

    expect(readScenarioEntry(scenario.id)).toMatchObject({
      status: 'ready',
      scenario: { id: scenario.id, meta: { title: 'Ready' } },
    });
    expect(readScenarioEntry('missing')).toEqual({ status: 'missing' });
    expect(getScenario('missing')).toBeUndefined();
  });

  it('reports corrupt JSON without deleting the only stored copy', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    localStorage.setItem(scenarioKey('broken'), '{not-json');
    localStorage.setItem(INDEX_KEY, JSON.stringify(['broken']));

    expect(readScenarioEntry('broken')).toEqual({ status: 'corrupt' });
    expect(localStorage.getItem(scenarioKey('broken'))).toBe('{not-json');
    expect(getScenario('broken')).toBeUndefined();
  });

  it('reports a migration failure as corrupt and preserves its bytes', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const raw = JSON.stringify({
      id: 'bad-migration',
      version: '2.0',
      meta: { title: 'Broken', created: '2026-08-24', modified: '2026-08-24' },
      startNodeId: 'n1',
      nodes: [null],
      edges: [],
    });
    localStorage.setItem(scenarioKey('bad-migration'), raw);

    expect(readScenarioEntry('bad-migration')).toEqual({ status: 'corrupt' });
    expect(localStorage.getItem(scenarioKey('bad-migration'))).toBe(raw);
  });

  it('maps a legacy-migration read exception to storage-unavailable', () => {
    const nativeGetItem = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string
    ) {
      if (key === LEGACY_KEY) throw new DOMException('blocked', 'SecurityError');
      return nativeGetItem.call(this, key);
    });

    expect(readScenarioEntry('anything')).toEqual({ status: 'storage-unavailable' });
    expect(() => getScenario('anything')).not.toThrow();
    expect(getScenario('anything')).toBeUndefined();
  });

  it('maps a one-Scenario body read exception to storage-unavailable', () => {
    const nativeGetItem = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string
    ) {
      if (key === scenarioKey('blocked')) throw new DOMException('blocked', 'SecurityError');
      return nativeGetItem.call(this, key);
    });

    expect(readScenarioEntry('blocked')).toEqual({ status: 'storage-unavailable' });
  });

  it('does not report missing when the requested legacy Scenario could not migrate', () => {
    const legacy = { ...createScenario('Legacy target'), id: 'legacy-target' };
    localStorage.setItem(LEGACY_KEY, JSON.stringify([legacy]));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });

    expect(readScenarioEntry('legacy-target')).toEqual({ status: 'storage-unavailable' });
    expect(localStorage.getItem(LEGACY_KEY)).not.toBeNull();
  });

  it('reads only the requested Scenario body key after migration is complete', () => {
    const first = saveScenario(createScenario('First')).scenario;
    const second = saveScenario(createScenario('Second')).scenario;
    const getItem = vi.spyOn(Storage.prototype, 'getItem');

    expect(readScenarioEntry(second.id).status).toBe('ready');

    const bodyReads = getItem.mock.calls
      .map(([key]) => String(key))
      .filter((key) => key.startsWith('cynario_scenario_') && key !== INDEX_KEY);
    expect(bodyReads).toContain(scenarioKey(second.id));
    expect(bodyReads).not.toContain(scenarioKey(first.id));
  });
});
