import type { Scenario } from '@/types/scenario';

/** Project the first Builder save without writing: absent markup inherits the browser engine;
 * an existing declaration remains the portable rendering contract. */
export function prepareScenarioForBuilderSave(
  scenario: Scenario,
  browserEngine: unknown
): Scenario {
  const validBrowserEngine =
    browserEngine === 'legacy' || browserEngine === 'markdoc' || browserEngine === 'remark'
      ? browserEngine
      : null;
  if (scenario.settings?.markup?.v === 1 || validBrowserEngine === null) return scenario;
  return {
    ...scenario,
    settings: {
      ...scenario.settings,
      markup: { v: 1, engine: validBrowserEngine },
    },
  };
}
