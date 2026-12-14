import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkSavedScenarioSnapshotToken,
  createScenario,
  readSavedScenarioSnapshot,
  type SavedScenarioSnapshotToken,
} from './storage';

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('saved facilitator Scenario snapshot adapter', () => {
  it('reads only the selected per-key bytes once and never migrates the library or writes', () => {
    const scenario = createScenario('Synthetic preparation');
    const key = `cynario_scenario_${scenario.id}`;
    const raw = JSON.stringify(scenario);
    localStorage.setItem(key, raw);
    localStorage.setItem('cynario_scenarios', JSON.stringify([createScenario('Legacy library')]));
    const read = vi.spyOn(Storage.prototype, 'getItem');
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    const result = readSavedScenarioSnapshot(scenario.id);
    expect(result.status).toBe('ready');
    expect(read.mock.calls).toEqual([[key]]);
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    if (result.status !== 'ready') throw new Error('Snapshot unavailable');
    expect(JSON.stringify(result.token)).toBe('{}');
    expect(checkSavedScenarioSnapshotToken(result.token)).toBe(true);
    // Even equivalent reserialization is a new source byte identity.
    localStorage.setItem(key, `${raw}\n`);
    expect(checkSavedScenarioSnapshotToken(result.token)).toBe(false);
  });

  it('migrates a valid old per-key receipt only in memory', () => {
    const scenario = { ...createScenario('Legacy receipt'), version: '2.0' };
    const raw = JSON.stringify(scenario);
    const key = `cynario_scenario_${scenario.id}`;
    localStorage.setItem(key, raw);
    const result = readSavedScenarioSnapshot(scenario.id);
    expect(result.status).toBe('ready');
    if (result.status !== 'ready') throw new Error('Snapshot unavailable');
    expect(result.scenario.version).toBe('3.0');
    expect(checkSavedScenarioSnapshotToken(result.token)).toBe(true);
    expect(localStorage.getItem(key)).toBe(raw);
  });

  it.each([
    ['invalid JSON', '{'],
    ['wrong root identity', JSON.stringify({ ...createScenario('Wrong'), id: 'other' })],
    ['future schema', JSON.stringify({ ...createScenario('Future'), id: 'test', version: '99.0' })],
    ['invalid receipt', JSON.stringify({ id: 'test', version: '3.0', nodes: [], edges: [] })],
  ])('refuses %s without modifying the source', (_label, raw) => {
    localStorage.setItem('cynario_scenario_test', raw);
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    expect(readSavedScenarioSnapshot('test')).toEqual({ status: 'corrupt' });
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(localStorage.getItem('cynario_scenario_test')).toBe(raw);
  });

  it.each([
    { title: '' },
    { title: '   ' },
    { title: null },
    { created: undefined },
    { created: 'not-a-date' },
    { modified: undefined },
    { modified: 'not-a-date' },
    { modified: 123 },
  ])('refuses invalid saved metadata %j without writing', (patch) => {
    const source = createScenario('Metadata fixture');
    const key = `cynario_scenario_${source.id}`;
    const raw = JSON.stringify({ ...source, meta: { ...source.meta, ...patch } });
    localStorage.setItem(key, raw);
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    expect(readSavedScenarioSnapshot(source.id)).toEqual({ status: 'corrupt' });
    expect(localStorage.getItem(key)).toBe(raw);
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('fails closed for missing, reserved, oversized, unavailable and forged-token sources', () => {
    expect(readSavedScenarioSnapshot('missing')).toEqual({ status: 'missing' });
    for (const id of [
      '',
      'index',
      'provenance_victim',
      'origin_victim',
      'import_revision_victim',
    ]) {
      expect(readSavedScenarioSnapshot(id)).toEqual({ status: 'corrupt' });
    }
    expect(checkSavedScenarioSnapshotToken({} as SavedScenarioSnapshotToken)).toBe(false);
    const read = vi
      .spyOn(Storage.prototype, 'getItem')
      .mockReturnValue('é'.repeat(4 * 1024 * 1024 + 1));
    expect(readSavedScenarioSnapshot('big')).toEqual({ status: 'oversized' });
    read.mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    expect(readSavedScenarioSnapshot('blocked')).toEqual({ status: 'storage-unavailable' });
  });

  it('does not recover from the old monolithic library and leaves it untouched', () => {
    const scenario = createScenario('Not yet split');
    const legacy = JSON.stringify([scenario]);
    localStorage.setItem('cynario_scenarios', legacy);
    expect(readSavedScenarioSnapshot(scenario.id)).toEqual({ status: 'missing' });
    expect(localStorage.getItem('cynario_scenarios')).toBe(legacy);
    expect(localStorage.length).toBe(1);
  });

  it('keeps token checks independent of mutable returned objects and detects deletion/unavailability', () => {
    const scenario = createScenario('Token source');
    const key = `cynario_scenario_${scenario.id}`;
    localStorage.setItem(key, JSON.stringify(scenario));
    const result = readSavedScenarioSnapshot(scenario.id);
    if (result.status !== 'ready') throw new Error('Snapshot unavailable');
    result.scenario.meta.title = 'Caller mutation';
    expect(checkSavedScenarioSnapshotToken(result.token)).toBe(true);
    localStorage.removeItem(key);
    expect(checkSavedScenarioSnapshotToken(result.token)).toBe(false);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Unavailable');
    });
    expect(checkSavedScenarioSnapshotToken(result.token)).toBe(false);
  });
});
