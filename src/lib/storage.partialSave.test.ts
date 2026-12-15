/**
 * `saveScenario` lands TWO writes: the Scenario body, then an append to the
 * library index. Under quota either can fail on its own, and each half-write
 * leaves a different mess behind:
 *
 *   body ok, index fails  → an orphaned body nothing can reach, still eating
 *                           the quota the author needs to free to retry
 *   body fails, index ok  → an index entry pointing at nothing, permanently,
 *                           because nothing later removes an id it cannot read
 *
 * The honest report (`persisted: false`) was already right. What was missing is
 * that a refused save should not leave residue: after a failure, storage should
 * look as it did before the attempt.
 *
 * Found while following the storage sweep's import finding (2026-08-18).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { saveScenario, getScenarios } from './storage';
import type { Scenario } from '@/types/scenario';

const INDEX_KEY = 'cynario_scenario_index';
const bodyKey = (id: string) => `cynario_scenario_${id}`;

function scenario(id: string): Scenario {
  return {
    id,
    version: '2',
    meta: { title: id, created: '2026-08-18T00:00:00Z', modified: '2026-08-18T00:00:00Z' },
    nodes: [
      { id: 'n1', type: 'node', position: { x: 0, y: 0 }, data: { title: 'S', content: '' } },
    ],
    edges: [],
  };
}

/** Fail only the writes whose key satisfies `failWhen`; let the rest through. */
function failWrites(failWhen: (key: string) => boolean) {
  const real = Storage.prototype.setItem;
  return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
    this: Storage,
    key: string,
    value: string
  ) {
    if (failWhen(key)) {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    }
    return real.call(this, key, value);
  });
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('a save that only half-lands', () => {
  it('leaves no orphaned body when the index append fails', () => {
    const spy = failWrites((key) => key === INDEX_KEY);

    const result = saveScenario(scenario('new-one'));

    expect(result.persisted).toBe(false);
    // The body must not linger: it is unreachable, and it occupies exactly the
    // room the author has to free before the retry can succeed.
    expect(localStorage.getItem(bodyKey('new-one'))).toBeNull();
    spy.mockRestore();
    expect(getScenarios()).toEqual([]);
  });

  it('leaves no dangling index entry when the body write fails', () => {
    const spy = failWrites((key) => key.startsWith('cynario_scenario_') && key !== INDEX_KEY);

    const result = saveScenario(scenario('new-one'));

    expect(result.persisted).toBe(false);
    spy.mockRestore();
    // An index listing an id with no body would stay there forever.
    expect(JSON.parse(localStorage.getItem(INDEX_KEY) ?? '[]')).not.toContain('new-one');
    expect(getScenarios()).toEqual([]);
  });

  it('does not disturb an existing Scenario when its update fails', () => {
    expect(saveScenario(scenario('kept')).persisted).toBe(true);
    const before = localStorage.getItem(bodyKey('kept'));

    const spy = failWrites((key) => key === bodyKey('kept'));
    const result = saveScenario({
      ...scenario('kept'),
      meta: { ...scenario('kept').meta, title: 'Edited' },
    });
    spy.mockRestore();

    expect(result.persisted).toBe(false);
    // The previously saved version survives — a failed update is not a delete.
    expect(localStorage.getItem(bodyKey('kept'))).toBe(before);
    expect(getScenarios().map((s) => s.id)).toEqual(['kept']);
  });

  it('still saves normally when nothing fails', () => {
    expect(saveScenario(scenario('fine')).persisted).toBe(true);
    expect(getScenarios().map((s) => s.id)).toEqual(['fine']);
  });
});
