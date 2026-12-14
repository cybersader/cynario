import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { createScenario, getScenario, saveScenario } from '@/lib/storage';
import {
  currentScenario,
  hasUnsavedChanges,
  loadScenarios,
  remove,
  scenarios,
} from './scenarioStore';

const INDEX_KEY = 'cynario_scenario_index';

beforeEach(() => {
  localStorage.clear();
  currentScenario.set(null);
  scenarios.set([]);
  hasUnsavedChanges.set(false);
});

afterEach(() => vi.restoreAllMocks());

describe('scenarioStore.remove', () => {
  it('returns false and leaves every store untouched when delete persistence fails', () => {
    const saved = saveScenario(createScenario('Keep me')).scenario;
    loadScenarios();
    currentScenario.set(saved);
    hasUnsavedChanges.set(true);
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

    expect(remove(saved.id)).toBe(false);
    expect(get(scenarios).map((scenario) => scenario.id)).toEqual([saved.id]);
    expect(get(currentScenario)?.id).toBe(saved.id);
    expect(get(hasUnsavedChanges)).toBe(true);
    expect(getScenario(saved.id)).toBeTruthy();
  });

  it('returns true and updates stores only after the delete lands', () => {
    const saved = saveScenario(createScenario('Delete me')).scenario;
    loadScenarios();
    currentScenario.set(saved);
    hasUnsavedChanges.set(true);

    expect(remove(saved.id)).toBe(true);
    expect(get(scenarios)).toEqual([]);
    expect(get(currentScenario)).toBeNull();
    expect(get(hasUnsavedChanges)).toBe(false);
  });
});
