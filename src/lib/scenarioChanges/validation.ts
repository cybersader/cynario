import {
  validateCurrentScenarioContract as currentScenarioValidator,
  validateScenarioChangeContract as validateChangeSet,
  type StandaloneValidationError,
} from './generated/validators.generated.js';
import type { CurrentScenario } from '@/types/scenario';
import type { ScenarioChangeSetV1 } from '@/types/scenarioChange';

export interface ScenarioChangeContractError {
  path: string;
  message: string;
  keyword: string;
}

function errorPath(error: StandaloneValidationError): string {
  if (error.keyword === 'additionalProperties') {
    const property = String(error.params.additionalProperty ?? '');
    return `${error.instancePath || '/'}${error.instancePath ? '/' : ''}${property}`;
  }
  return error.instancePath || '/';
}

function contractErrors(
  errors: StandaloneValidationError[] | null | undefined
): ScenarioChangeContractError[] {
  return (errors ?? []).map((error) => ({
    path: errorPath(error),
    message: error.message ?? 'invalid value',
    keyword: error.keyword,
  }));
}

export type ScenarioChangeContractValidation =
  | { ok: true; change: ScenarioChangeSetV1 }
  | { ok: false; errors: ScenarioChangeContractError[] };

/** Validate only the exact untrusted wire shape; this function never coerces or mutates input. */
export function validateScenarioChangeContract(value: unknown): ScenarioChangeContractValidation {
  if (validateChangeSet(value)) {
    return { ok: true, change: value };
  }
  return { ok: false, errors: contractErrors(validateChangeSet.errors) };
}

export type CurrentScenarioContractValidation =
  | { ok: true; scenario: CurrentScenario }
  | { ok: false; errors: ScenarioChangeContractError[] };

/** Validate the complete compiled result against the exact current Scenario definition. */
export function validateCurrentScenarioContract(value: unknown): CurrentScenarioContractValidation {
  if (currentScenarioValidator(value)) {
    return { ok: true, scenario: value };
  }
  return { ok: false, errors: contractErrors(currentScenarioValidator.errors) };
}

/**
 * The wire timestamp is the exact UTC instant emitted by Date#toISOString.
 * The round-trip rejects impossible calendar dates that a regular expression
 * alone would normalize (for example 2026-02-31).
 */
export function isCanonicalScenarioChangeTimestamp(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value;
}
