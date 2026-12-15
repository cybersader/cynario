import { describe, expect, it } from 'vitest';
import {
  CRITICAL_STARTUP_ISOLATION_CHECKS,
  PRODUCTION_CSP_SOURCE_CHECKS,
  findJavaScriptSourceViolations,
} from './productionCspPolicy';

describe('production CSP JavaScript policy', () => {
  it('rejects dynamic code and AJV compiler paths in lazy production assets', () => {
    const assets = [
      { path: 'assets/ordinary.js', source: 'export const ready = true;' },
      {
        path: 'assets/lazy-change-review.js',
        source: 'import "ajv/dist/compile/codegen"; const compile = Function("return 1");',
      },
    ];

    expect(findJavaScriptSourceViolations(assets, PRODUCTION_CSP_SOURCE_CHECKS)).toEqual([
      'assets/lazy-change-review.js: Function constructor call',
      'assets/lazy-change-review.js: AJV runtime compiler path',
    ]);
  });

  it('rejects optional Scenario-change validators in ordinary startup chunks', () => {
    const assets = [
      {
        path: 'assets/builder-startup.js',
        source:
          'const format = "cynario-scenario-change/1"; const projection = "current-scenario-validator.json";',
      },
    ];

    expect(findJavaScriptSourceViolations(assets, CRITICAL_STARTUP_ISOLATION_CHECKS)).toEqual([
      'assets/builder-startup.js: Scenario-change wire contract in ordinary startup',
      'assets/builder-startup.js: CurrentScenario standalone validator in ordinary startup',
    ]);
  });

  it('accepts generated validation code that contains no compiler or dynamic-code path', () => {
    const assets = [
      {
        path: 'assets/validation.js',
        source: 'export function validate(value) { return value !== null; }',
      },
    ];

    expect(findJavaScriptSourceViolations(assets, PRODUCTION_CSP_SOURCE_CHECKS)).toEqual([]);
    expect(findJavaScriptSourceViolations(assets, CRITICAL_STARTUP_ISOLATION_CHECKS)).toEqual([]);
  });
});
