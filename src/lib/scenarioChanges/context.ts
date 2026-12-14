import type { ContentFingerprint } from '@/lib/learning/contentFingerprint';
import { scenarioChangeTargetFingerprint } from '@/lib/scenarioChanges/targetFingerprint';
import { SCHEMA_VERSION } from '@/types/schemaVersion';
import {
  SCENARIO_CHANGE_FORMAT,
  SUPPORTED_SCENARIO_CHANGE_OPERATIONS,
  type SupportedScenarioChangeOperation,
} from '@/types/scenarioChange';
import type { Scenario, ScenarioMarkup } from '@/types/scenario';
import type { CurrentSchemaVersion } from '@/types/schemaVersion';

export interface ScenarioChangeContinuationTarget {
  scenarioId: string;
  schemaVersion: CurrentSchemaVersion;
  baseFingerprint: ContentFingerprint;
  artifactFormat: typeof SCENARIO_CHANGE_FORMAT;
  supportedOperations: readonly SupportedScenarioChangeOperation[];
}

/**
 * Build the provider-neutral coordinates for the next AI-authored change set.
 * The digest is taken from one snapshot so the target cannot mix fields from
 * different in-place states while the asynchronous hash is being calculated.
 */
export async function createScenarioChangeContinuationTarget(
  scenario: Scenario,
  browserEngine?: ScenarioMarkup['engine']
): Promise<ScenarioChangeContinuationTarget> {
  const snapshot = JSON.parse(JSON.stringify(scenario)) as Scenario;
  if (snapshot.version !== SCHEMA_VERSION) {
    throw new Error(
      `AI changes require the current Scenario schema ${SCHEMA_VERSION}, not ${snapshot.version}.`
    );
  }

  return {
    scenarioId: snapshot.id,
    schemaVersion: SCHEMA_VERSION,
    baseFingerprint: await scenarioChangeTargetFingerprint(snapshot, browserEngine),
    artifactFormat: SCENARIO_CHANGE_FORMAT,
    supportedOperations: [...SUPPORTED_SCENARIO_CHANGE_OPERATIONS],
  };
}

export function scenarioChangeContinuationTargetText(
  target: ScenarioChangeContinuationTarget
): string {
  return `${JSON.stringify(target, null, 2)}\n`;
}
