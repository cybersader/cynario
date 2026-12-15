/**
 * A Scenario id must never collide with a reserved storage key.
 *
 * `scenarioKey(id)` is `cynario_scenario_${id}` and the library index lives at
 * `cynario_scenario_index` — so a Scenario whose id is literally `index` writes
 * its body straight over the index. Nothing constrains ids to uuids: validation
 * asks only for a non-empty string, so an imported `.cynario` file carries its
 * own id, and the legacy migration replays whatever ids it finds.
 *
 * Found by an adversarial storage sweep (2026-08-18) and reproduced here before
 * it was fixed: the write landed, the index was then rewritten as `["index"]`,
 * and `getScenarios()` came back empty — the whole library gone.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { getScenarios, saveScenario, getScenario, deleteScenario } from './storage';
import type { Scenario } from '@/types/scenario';

const INDEX_KEY = 'cynario_scenario_index';

function scenario(id: string, title = id): Scenario {
  return {
    id,
    version: '2',
    meta: { title, created: '2026-08-18T00:00:00Z', modified: '2026-08-18T00:00:00Z' },
    nodes: [
      { id: 'n1', type: 'node', position: { x: 0, y: 0 }, data: { title: 'S', content: '' } },
    ],
    edges: [],
  };
}

beforeEach(() => localStorage.clear());

describe('a Scenario whose id would claim a reserved key', () => {
  it('is refused rather than written over the library index', () => {
    const real = saveScenario(scenario('real-work', 'Work I care about'));
    expect(real.persisted).toBe(true);

    const hostile = saveScenario(scenario('index', 'Claims the index key'));

    // Refused honestly — the caller is told the write did not land.
    expect(hostile.persisted).toBe(false);
    // ...and the library is intact.
    expect(getScenarios().map((s) => s.id)).toEqual(['real-work']);
    expect(getScenario('real-work')?.meta.title).toBe('Work I care about');
    expect(JSON.parse(localStorage.getItem(INDEX_KEY) ?? '[]')).toEqual(['real-work']);
  });

  it('leaves an empty library empty rather than corrupting it', () => {
    expect(saveScenario(scenario('index')).persisted).toBe(false);
    expect(getScenarios()).toEqual([]);
  });

  it('still refuses when the reserved id arrives through the legacy blob', () => {
    localStorage.setItem(
      'cynario_scenarios',
      JSON.stringify([scenario('index'), scenario('keep')])
    );

    const library = getScenarios();

    expect(library.map((s) => s.id)).toEqual(['keep']);
    // The legacy blob is retained, because not everything in it was migrated —
    // dropping it here would destroy the only copy of the refused record.
    expect(localStorage.getItem('cynario_scenarios')).not.toBeNull();
  });

  it('cannot be deleted either — that would remove the index itself', () => {
    saveScenario(scenario('real-work'));

    expect(deleteScenario('index')).toBe(false);

    expect(localStorage.getItem(INDEX_KEY)).not.toBeNull();
    expect(getScenarios().map((s) => s.id)).toEqual(['real-work']);
  });

  it('does not refuse ordinary ids that merely contain the word', () => {
    expect(saveScenario(scenario('index-of-threats')).persisted).toBe(true);
    expect(saveScenario(scenario('my-index')).persisted).toBe(true);
    expect(getScenarios().map((s) => s.id)).toEqual(['index-of-threats', 'my-index']);
  });
});
