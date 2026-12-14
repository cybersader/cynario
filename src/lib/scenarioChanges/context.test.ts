import { describe, expect, it } from 'vitest';
import { scenarioChangeTargetFingerprint } from '@/lib/scenarioChanges/targetFingerprint';
import { createAiContextExample } from '@/lib/aiContextPack';
import type { Scenario } from '@/types/scenario';
import { SCHEMA_VERSION } from '@/types/schemaVersion';
import {
  SCENARIO_CHANGE_FORMAT,
  SUPPORTED_SCENARIO_CHANGE_OPERATIONS,
} from '@/types/scenarioChange';
import {
  createScenarioChangeContinuationTarget,
  scenarioChangeContinuationTargetText,
} from './context';

describe('Scenario change continuation target', () => {
  it('uses the app-owned Scenario ID and exact current content fingerprint', async () => {
    const imported = structuredClone(createAiContextExample().scenario);
    imported.id = '90000000-0000-4000-8000-000000000001';
    imported.meta.created = '2026-08-25T10:00:00.000Z';
    imported.meta.modified = '2026-08-25T10:01:00.000Z';

    const target = await createScenarioChangeContinuationTarget(imported);

    expect(target).toEqual({
      scenarioId: imported.id,
      schemaVersion: SCHEMA_VERSION,
      baseFingerprint: await scenarioChangeTargetFingerprint(imported),
      artifactFormat: SCENARIO_CHANGE_FORMAT,
      supportedOperations: [...SUPPORTED_SCENARIO_CHANGE_OPERATIONS],
    });
    expect(target.scenarioId).not.toBe(createAiContextExample().scenario.id);
    expect(JSON.parse(scenarioChangeContinuationTargetText(target))).toEqual(target);
  });

  it('changes only when fingerprinted Scenario content changes, not for canvas positions, local identity or dates', async () => {
    const first = structuredClone(createAiContextExample().scenario);
    const second = structuredClone(first);
    second.id = '90000000-0000-4000-8000-000000000002';
    second.meta.created = '2026-08-25T11:00:00.000Z';
    second.meta.modified = '2026-08-25T11:01:00.000Z';

    second.nodes[0].position = { x: 1234, y: 5678 };
    const firstTarget = await createScenarioChangeContinuationTarget(first);
    const secondTarget = await createScenarioChangeContinuationTarget(second);
    expect(secondTarget.baseFingerprint).toBe(firstTarget.baseFingerprint);

    second.nodes[0].data.title = 'Changed after the target was copied.';
    const changedTarget = await createScenarioChangeContinuationTarget(second);
    expect(changedTarget.baseFingerprint).not.toBe(firstTarget.baseFingerprint);
  });

  it('refuses to advertise a continuation target for an older Scenario contract', async () => {
    const scenario: Scenario = structuredClone(createAiContextExample().scenario);
    scenario.version = '2.0';

    await expect(createScenarioChangeContinuationTarget(scenario)).rejects.toThrow(
      /require the current Scenario schema/
    );
  });
});
