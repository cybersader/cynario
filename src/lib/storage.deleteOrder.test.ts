/**
 * A delete that reports failure must not already have deleted.
 *
 * `deleteScenario` removed the body FIRST and then rewrote the index, and it is
 * the index write whose landing it reports. So when that write failed the
 * function returned false — "the delete did not land" — after the Scenario, its
 * play log, its provenance and its workspace record were already gone, with no
 * copy anywhere. The caller is told to try again; there is nothing left to try
 * again on.
 *
 * The safe order is the reverse: drop it from the library first, and only
 * destroy anything once that has actually landed. The residual failure then
 * points the harmless way — an unreferenced body left behind by a Scenario the
 * author did ask to be rid of.
 *
 * Found while sweeping multi-write operations after the partial-save fix
 * (2026-08-18).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { saveScenario, deleteScenario, getScenarios, getScenario } from './storage';
import { getScenarioProvenance, saveScenarioProvenance } from './scenarioProvenance';
import type { Scenario } from '@/types/scenario';

const INDEX_KEY = 'cynario_scenario_index';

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

function provenanceFor(scenarioId: string) {
  return {
    format: 'scenario-provenance/1' as const,
    classification: 'protected-source' as const,
    scenarioId,
    sourceUrl: 'https://example.org/source.json',
    sourceId: 'src-1',
    revision: 'rev-3',
    originalScenarioId: 'orig-1',
    importedAt: '2026-08-18T00:00:00Z',
    publisher: { status: 'unsigned' as const },
  };
}

function failIndexWrites() {
  const real = Storage.prototype.setItem;
  return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
    this: Storage,
    key: string,
    value: string
  ) {
    if (key === INDEX_KEY) throw new Error('QuotaExceededError');
    return real.call(this, key, value);
  });
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('a delete that cannot update the library', () => {
  it('reports failure without having destroyed anything', () => {
    const kept = saveScenario(scenario('keep-me')).scenario;
    expect(saveScenarioProvenance(provenanceFor(kept.id))).toBe(true);

    const spy = failIndexWrites();
    const result = deleteScenario(kept.id);
    spy.mockRestore();

    expect(result).toBe(false);
    // Everything the caller was told still exists, actually still exists.
    expect(getScenario(kept.id)).toBeTruthy();
    expect(getScenarios().map((s) => s.id)).toEqual([kept.id]);
    expect(getScenarioProvenance(kept.id)).not.toBeNull();
  });

  it('does not strand its neighbours either', () => {
    saveScenario(scenario('first'));
    saveScenario(scenario('second'));

    const spy = failIndexWrites();
    deleteScenario('first');
    spy.mockRestore();

    expect(getScenarios().map((s) => s.id)).toEqual(['first', 'second']);
  });

  it('still deletes properly when the library write lands', () => {
    const gone = saveScenario(scenario('delete-me')).scenario;
    saveScenarioProvenance(provenanceFor(gone.id));
    saveScenario(scenario('survivor'));

    expect(deleteScenario(gone.id)).toBe(true);

    expect(getScenario(gone.id)).toBeUndefined();
    expect(getScenarios().map((s) => s.id)).toEqual(['survivor']);
    // The satellites go with it — no orphan keys left behind.
    expect(getScenarioProvenance(gone.id)).toBeNull();
    expect(localStorage.getItem(`cynario_scenario_${gone.id}`)).toBeNull();
  });
});
