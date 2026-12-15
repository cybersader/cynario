import { scenarioContentFingerprint } from '@/lib/learning/contentFingerprint';
import { prepareScenarioForBuilderSave } from '@/lib/markup/builderSaveBaseline';
import type { Scenario, ScenarioMarkup } from '@/types/scenario';

/** Canvas placement is local editing context, not a reason to invalidate a change kit. */
export function scenarioChangeTargetFingerprint(
  scenario: Scenario,
  browserEngine: ScenarioMarkup['engine'] = 'markdoc'
) {
  return scenarioContentFingerprint({
    ...prepareScenarioForBuilderSave(scenario, browserEngine),
    nodes: scenario.nodes.map((node) => ({ ...node, position: { x: 0, y: 0 } })),
  });
}
