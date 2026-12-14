export interface JavaScriptAssetSource {
  path: string;
  source: string;
}

export interface JavaScriptSourceCheck {
  label: string;
  pattern: RegExp;
}

/** Dynamic-code and browser AJV compiler paths forbidden in every production JavaScript asset. */
export const PRODUCTION_CSP_SOURCE_CHECKS: readonly JavaScriptSourceCheck[] = [
  { label: 'new Function constructor', pattern: /\bnew\s+Function\s*\(/ },
  { label: 'Function constructor call', pattern: /(?:^|[^.$\w])Function\s*\(/ },
  { label: 'direct eval call', pattern: /(?:^|[^.$\w])eval\s*\(/ },
  {
    label: 'AJV runtime compiler path',
    pattern: /(?:ajv\/dist\/compile|ajv\/lib\/compile|compile\/codegen)/i,
  },
];

/** Optional Scenario-change code must remain outside ordinary route startup graphs. */
export const CRITICAL_STARTUP_ISOLATION_CHECKS: readonly JavaScriptSourceCheck[] = [
  ...PRODUCTION_CSP_SOURCE_CHECKS,
  {
    label: 'Scenario-change wire contract in ordinary startup',
    pattern: /cynario-scenario-change\/1/,
  },
  {
    label: 'CurrentScenario standalone validator in ordinary startup',
    pattern: /current-scenario-validator\.json/,
  },
];

export function findJavaScriptSourceViolations(
  assets: readonly JavaScriptAssetSource[],
  checks: readonly JavaScriptSourceCheck[]
): string[] {
  const failures: string[] = [];
  for (const asset of assets) {
    for (const check of checks) {
      check.pattern.lastIndex = 0;
      if (check.pattern.test(asset.source)) failures.push(`${asset.path}: ${check.label}`);
    }
  }
  return failures;
}
