import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { createScenario, getScenarios, saveScenario } from '@/lib/storage';
import { saveScenarioProvenance } from '@/lib/scenarioProvenance';
import { currentScenario, loadScenarios, scenarios } from '@/stores/scenarioStore';
import {
  deleteScenarioAction,
  discardUnreadableRunAction,
  duplicateScenarioAction,
  exportScenarioAction,
} from './actions';

const INDEX_KEY = 'cynario_scenario_index';

function protect(scenarioId: string): void {
  saveScenarioProvenance({
    format: 'scenario-provenance/1',
    classification: 'protected-source',
    scenarioId,
    sourceUrl: 'https://protected.example/source.json',
    sourceId: 'source-1',
    revision: 'revision-1',
    originalScenarioId: 'published-1',
    importedAt: '2026-08-24T00:00:00.000Z',
    publisher: { status: 'unsigned' },
  });
}

beforeEach(() => {
  localStorage.clear();
  scenarios.set([]);
  currentScenario.set(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('Scenario Home actions', () => {
  it('duplicates to the new Scenario Home URL', () => {
    const source = saveScenario(createScenario('Original')).scenario;

    const result = duplicateScenarioAction(source);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.scenario.id).not.toBe(source.id);
    expect(result.destination).toBe(
      `/scenarios/detail?id=${encodeURIComponent(result.scenario.id)}`
    );
    expect(getScenarios().map((scenario) => scenario.id)).toEqual([source.id, result.scenario.id]);
  });

  it('returns a closed failure and rolls back the duplicate when provenance cannot copy', () => {
    const source = saveScenario(createScenario('Protected original')).scenario;
    protect(source.id);
    const nativeSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (
        key.startsWith('cynario_scenario_provenance_') &&
        key !== `cynario_scenario_provenance_${source.id}`
      ) {
        throw new DOMException('full', 'QuotaExceededError');
      }
      return nativeSetItem.call(this, key, value);
    });

    expect(duplicateScenarioAction(source)).toEqual({ ok: false, reason: 'duplicate-failed' });
    expect(getScenarios().map((scenario) => scenario.id)).toEqual([source.id]);
  });

  it('returns the library destination only after delete persistence succeeds', () => {
    const saved = saveScenario(createScenario('Delete')).scenario;
    loadScenarios();
    currentScenario.set(saved);

    expect(deleteScenarioAction(saved.id)).toEqual({ ok: true, destination: '/scenarios' });
    expect(get(scenarios)).toEqual([]);
    expect(get(currentScenario)).toBeNull();
  });

  it('keeps the Scenario and returns no destination when delete persistence fails', () => {
    const saved = saveScenario(createScenario('Keep')).scenario;
    loadScenarios();
    currentScenario.set(saved);
    const nativeSetItem = Storage.prototype.setItem;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (key === INDEX_KEY) throw new DOMException('full', 'QuotaExceededError');
      return nativeSetItem.call(this, key, value);
    });

    expect(deleteScenarioAction(saved.id)).toEqual({ ok: false, reason: 'delete-failed' });
    expect(get(scenarios).map((scenario) => scenario.id)).toEqual([saved.id]);
    expect(get(currentScenario)?.id).toBe(saved.id);
  });

  it('does not download when protected disclosure is cancelled', async () => {
    const scenario = saveScenario(createScenario('Protected export')).scenario;
    protect(scenario.id);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await expect(exportScenarioAction(scenario, async () => false)).resolves.toEqual({
      ok: false,
      reason: 'cancelled',
    });
    expect(click).not.toHaveBeenCalled();
  });

  it('downloads after protected disclosure is confirmed', async () => {
    const scenario = saveScenario(createScenario('Protected export')).scenario;
    protect(scenario.id);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:scenario');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await expect(exportScenarioAction(scenario, async () => true)).resolves.toEqual({ ok: true });
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('discards only a run the runtime classifies as unreadable', () => {
    const key = 'cynario_playlog_unreadable';
    localStorage.setItem(key, '{not-json');

    expect(discardUnreadableRunAction('unreadable')).toEqual({ ok: true });
    expect(localStorage.getItem(key)).toBeNull();
    expect(discardUnreadableRunAction('unreadable')).toEqual({
      ok: false,
      reason: 'run-not-unreadable',
    });
  });

  it('returns a closed failure when an unreadable run cannot be removed', () => {
    const key = 'cynario_playlog_unreadable';
    localStorage.setItem(key, '{not-json');
    const nativeRemoveItem = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (
      this: Storage,
      candidate: string
    ) {
      if (candidate === key) throw new DOMException('blocked', 'SecurityError');
      return nativeRemoveItem.call(this, candidate);
    });

    expect(discardUnreadableRunAction('unreadable')).toEqual({
      ok: false,
      reason: 'discard-failed',
    });
  });
});
