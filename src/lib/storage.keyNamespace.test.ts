/**
 * Scenario bodies share one key namespace with three sibling record families:
 *
 *   cynario_scenario_<id>                       the Scenario itself
 *   cynario_scenario_index                      the library index
 *   cynario_scenario_origin_<id>                marketplace lineage
 *   cynario_scenario_provenance_<id>            protected-source handling
 *   cynario_scenario_import_revision_<id>       update tracking
 *
 * So a Scenario whose id is `provenance_<victim>` writes its body over the
 * VICTIM's provenance record. Ids are not uuids by contract — validation asks
 * for a non-empty string and the sibling modules only reject control
 * characters, so an imported `.cynario` file can carry exactly that id.
 *
 * Provenance is the sharp one. `getScenarioProvenance` deletes any record that
 * fails to parse, and ShareModal's `allowProtectedDisclosure()` returns true
 * immediately when a Scenario has no provenance — so destroying the record
 * silently removes the "you may not be allowed to disclose this" confirmation
 * from a protected-source Scenario. That is a fail-open, not just data loss.
 *
 * The crafted ids here are DERIVED from the real keys the sibling modules
 * write, so if a prefix ever changes these tests follow it instead of going
 * quietly out of date.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { saveScenario, getScenario, getScenarios } from './storage';
import { getScenarioProvenance, saveScenarioProvenance } from './scenarioProvenance';
import { getScenarioOrigin, saveScenarioOrigin, createScenarioOrigin } from './scenarioOrigin';
import type { Scenario } from '@/types/scenario';

const BODY_PREFIX = 'cynario_scenario_';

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

/** The id a hostile Scenario would need to land on `victim`'s sibling record. */
function idThatClaims(siblingKey: string): string {
  expect(siblingKey.startsWith(BODY_PREFIX)).toBe(true);
  return siblingKey.slice(BODY_PREFIX.length);
}

function keyStartingWith(prefix: string): string {
  const key = Object.keys(localStorage).find((k) => k.startsWith(prefix));
  expect(key, `expected a ${prefix}… key to exist`).toBeTruthy();
  return key!;
}

beforeEach(() => localStorage.clear());

describe('a Scenario id that claims a sibling record’s key', () => {
  it('cannot strip a protected-source Scenario of its disclosure gate', () => {
    const victim = saveScenario(scenario('victim-1')).scenario;
    expect(
      saveScenarioProvenance({
        format: 'scenario-provenance/1',
        classification: 'protected-source',
        scenarioId: victim.id,
        sourceUrl: 'https://example.org/source.json',
        sourceId: 'src-1',
        revision: 'rev-3',
        originalScenarioId: 'orig-1',
        importedAt: '2026-08-18T00:00:00Z',
        publisher: { status: 'unsigned' },
      })
    ).toBe(true);
    expect(getScenarioProvenance(victim.id)).not.toBeNull();

    const crafted = idThatClaims(keyStartingWith('cynario_scenario_provenance_'));
    const hostile = saveScenario(scenario(crafted, 'Claims the provenance key'));

    expect(hostile.persisted).toBe(false);
    // The gate is still there: ShareModal asks before a protected-source share.
    expect(getScenarioProvenance(victim.id)).not.toBeNull();
    expect(getScenarios().map((s) => s.id)).toEqual([victim.id]);
  });

  it('cannot destroy a Scenario’s marketplace lineage', () => {
    const victim = saveScenario(scenario('victim-2')).scenario;
    expect(
      saveScenarioOrigin(
        createScenarioOrigin({
          scenarioId: victim.id,
          sourceId: 'src-1',
          entryId: 'entry-1',
          relationship: 'saved-copy',
          importedAt: '2026-08-18T00:00:00Z',
        })
      )
    ).toBe(true);

    const crafted = idThatClaims(keyStartingWith('cynario_scenario_origin_'));
    expect(saveScenario(scenario(crafted)).persisted).toBe(false);

    expect(getScenarioOrigin(victim.id)).not.toBeNull();
  });

  it('leaves ordinary Scenarios completely alone', () => {
    for (const id of ['origin-story', 'provenance', 'my_origin_notes', 'index-of-threats']) {
      expect(saveScenario(scenario(id)).persisted, id).toBe(true);
      expect(getScenario(id)?.id, id).toBe(id);
    }
  });
});
