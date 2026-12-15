import {
  getScenarioImportRevision,
  type ScenarioImportRevision,
} from '@/lib/scenarioImportRevision';
import { getScenarioOrigin, type ScenarioOrigin } from '@/lib/scenarioOrigin';
import { readScenarioProvenance, type ProtectedScenarioProvenance } from '@/lib/scenarioProvenance';

export type OptionalSidecar<T> =
  | { status: 'ready'; value: T }
  | { status: 'missing' }
  | { status: 'unavailable' }
  | { status: 'unreadable' };

export interface ScenarioHomeSidecars {
  marketplaceOrigin: OptionalSidecar<ScenarioOrigin>;
  marketplaceImportRevision: OptionalSidecar<ScenarioImportRevision>;
  protectedProvenance: OptionalSidecar<ProtectedScenarioProvenance>;
}

function readOptional<T>(reader: () => T | null): OptionalSidecar<T> {
  try {
    if (typeof localStorage === 'undefined') return { status: 'unavailable' };
    const value = reader();
    return value ? { status: 'ready', value } : { status: 'missing' };
  } catch {
    return { status: 'unavailable' };
  }
}

function readProtected(scenarioId: string): OptionalSidecar<ProtectedScenarioProvenance> {
  try {
    const result = readScenarioProvenance(scenarioId);
    if (result.status === 'ready') return { status: 'ready', value: result.provenance };
    if (result.status === 'missing') return { status: 'missing' };
    if (result.status === 'corrupt') return { status: 'unreadable' };
    return { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  }
}

/**
 * Read local-only lineage and handling companions independently. Marketplace
 * lineage never becomes protected-source provenance, and this reader performs
 * no source polling, revision comparison, fetch, DNS lookup, or other network check.
 */
export function readSidecars(scenarioId: string): ScenarioHomeSidecars {
  return {
    marketplaceOrigin: readOptional(() => getScenarioOrigin(scenarioId)),
    marketplaceImportRevision: readOptional(() => getScenarioImportRevision(scenarioId)),
    protectedProvenance: readProtected(scenarioId),
  };
}
