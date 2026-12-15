const BUILDER_PATH = '/builder';

/** Build the canonical same-origin Builder path for one persisted Scenario ID. */
export function createBuilderScenarioPath(scenarioId: string): string {
  return `${BUILDER_PATH}?id=${encodeURIComponent(scenarioId)}`;
}

/** Read the Scenario coordinate consumed by ordinary Builder startup. */
export function readBuilderScenarioId(search: string): string | null {
  return new URLSearchParams(search).get('id');
}

/** Navigate only after the caller has completed its persistence boundary. */
export function navigateToBuilderScenario(scenarioId: string): void {
  window.location.href = createBuilderScenarioPath(scenarioId);
}
