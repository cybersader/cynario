import type { Scenario } from '@/types/scenario';
import { getScenarioImportRevision } from './scenarioImportRevision';
import { getScenarioOrigin, type ScenarioOrigin } from './scenarioOrigin';
import {
  getScenarioProvenance,
  normalizeProtectedScenarioSourceUrl,
  type ProtectedScenarioProvenance,
} from './scenarioProvenance';
import {
  parseOptionalPublisherSourceIdentity,
  type PublisherSourceIdentity,
} from './sourceIdentity';

export type SavedRevisionComparison = 'exact-current' | 'different' | null;

export interface PlainSavedScenarioSelection {
  kind: 'marketplace';
  scenario: Scenario;
  origin: ScenarioOrigin;
  savedPublisherIdentity?: PublisherSourceIdentity;
  revisionComparison: SavedRevisionComparison;
}

export interface ProtectedSavedScenarioSelection {
  kind: 'protected';
  scenario: Scenario;
  provenance: ProtectedScenarioProvenance;
  savedPublisherIdentity: PublisherSourceIdentity;
  revisionComparison: SavedRevisionComparison;
}

interface RankedCandidate<T> {
  value: T;
  scenarioId: string;
  importedAt: string;
  exactCurrentRevision: boolean;
}

export interface SelectPlainSavedScenarioOptions {
  scenarios: readonly Scenario[];
  sourceId: string;
  entryId: string;
  equivalentSourceIds?: readonly string[];
  currentPublisherIdentity?: PublisherSourceIdentity;
}

/** Select one direct plain saved copy without depending on storage/index enumeration order. */
export function selectPlainSavedScenario(
  options: SelectPlainSavedScenarioOptions
): PlainSavedScenarioSelection | null {
  const sourceIds = normalizeSourceIds(options.sourceId, options.equivalentSourceIds ?? []);
  const entryId = requireCoordinate(options.entryId);
  const currentIdentity = normalizePublisherIdentity(options.currentPublisherIdentity);
  if (!sourceIds || !entryId) return null;

  const candidates: RankedCandidate<PlainSavedScenarioSelection>[] = [];
  for (const scenario of uniqueScenarios(options.scenarios)) {
    const origin = getScenarioOrigin(scenario.id);
    if (
      !origin ||
      origin.relationship !== 'saved-copy' ||
      origin.entryId !== entryId ||
      !sourceIds.has(origin.sourceId)
    ) {
      continue;
    }

    const companion = getScenarioImportRevision(scenario.id);
    const savedPublisherIdentity = companion
      ? { sourceId: companion.publisherSourceId, revision: companion.publisherRevision }
      : undefined;
    const revisionComparison = compareRevision(savedPublisherIdentity, currentIdentity);
    candidates.push({
      value: {
        kind: 'marketplace',
        scenario,
        origin,
        ...(savedPublisherIdentity ? { savedPublisherIdentity } : {}),
        revisionComparison,
      },
      scenarioId: scenario.id,
      importedAt: origin.importedAt,
      exactCurrentRevision: revisionComparison === 'exact-current',
    });
  }

  return selectRanked(candidates)?.value ?? null;
}

export interface SelectProtectedSavedScenarioOptions {
  scenarios: readonly Scenario[];
  sourceUrl: string;
  originalScenarioId: string;
  currentPublisherIdentity?: PublisherSourceIdentity;
}

/** Select one direct protected saved copy while excluding locally derived duplicates. */
export function selectProtectedSavedScenario(
  options: SelectProtectedSavedScenarioOptions
): ProtectedSavedScenarioSelection | null {
  let sourceUrl: string;
  try {
    sourceUrl = normalizeProtectedScenarioSourceUrl(options.sourceUrl);
  } catch {
    return null;
  }
  const originalScenarioId = requireCoordinate(options.originalScenarioId);
  const currentIdentity = normalizeProtectedPublisherIdentity(options.currentPublisherIdentity);
  if (!originalScenarioId) return null;

  const candidates: RankedCandidate<ProtectedSavedScenarioSelection>[] = [];
  for (const scenario of uniqueScenarios(options.scenarios)) {
    const provenance = getScenarioProvenance(scenario.id);
    if (
      !provenance ||
      provenance.sourceUrl !== sourceUrl ||
      provenance.originalScenarioId !== originalScenarioId ||
      provenance.derivedFromScenarioId
    ) {
      continue;
    }

    const savedPublisherIdentity = {
      sourceId: provenance.sourceId,
      revision: provenance.revision,
    };
    const revisionComparison = compareRevision(savedPublisherIdentity, currentIdentity);
    candidates.push({
      value: {
        kind: 'protected',
        scenario,
        provenance,
        savedPublisherIdentity,
        revisionComparison,
      },
      scenarioId: scenario.id,
      importedAt: provenance.importedAt,
      exactCurrentRevision: revisionComparison === 'exact-current',
    });
  }

  return selectRanked(candidates)?.value ?? null;
}

function compareRevision(
  saved: PublisherSourceIdentity | undefined,
  current: PublisherSourceIdentity | undefined
): SavedRevisionComparison {
  if (!saved || !current || saved.sourceId !== current.sourceId) return null;
  return saved.revision === current.revision ? 'exact-current' : 'different';
}

function selectRanked<T>(candidates: RankedCandidate<T>[]): RankedCandidate<T> | undefined {
  return candidates.sort((left, right) => {
    if (left.exactCurrentRevision !== right.exactCurrentRevision) {
      return left.exactCurrentRevision ? -1 : 1;
    }
    const timestampDifference = Date.parse(right.importedAt) - Date.parse(left.importedAt);
    if (timestampDifference !== 0) return timestampDifference;
    return left.scenarioId < right.scenarioId ? -1 : left.scenarioId > right.scenarioId ? 1 : 0;
  })[0];
}

function normalizeSourceIds(
  sourceId: string,
  equivalentSourceIds: readonly string[]
): Set<string> | null {
  const exact = requireCoordinate(sourceId);
  if (!exact) return null;
  const ids = new Set<string>([exact]);
  for (const candidate of equivalentSourceIds) {
    const normalized = requireCoordinate(candidate);
    if (!normalized) return null;
    ids.add(normalized);
  }
  return ids;
}

function normalizePublisherIdentity(
  identity: PublisherSourceIdentity | undefined
): PublisherSourceIdentity | undefined {
  if (!identity) return undefined;
  const parsed = parseOptionalPublisherSourceIdentity(
    identity.sourceId,
    identity.revision,
    true,
    true
  );
  return parsed.ok ? parsed.identity : undefined;
}

function normalizeProtectedPublisherIdentity(
  identity: PublisherSourceIdentity | undefined
): PublisherSourceIdentity | undefined {
  if (
    !identity ||
    !isProtectedSafeText(identity.sourceId) ||
    !isProtectedSafeText(identity.revision)
  ) {
    return undefined;
  }
  return identity;
}

function isProtectedSafeText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 256 &&
    !Array.from(value).some((character) => {
      const code = character.charCodeAt(0);
      return code <= 0x1f || code === 0x7f;
    })
  );
}

function uniqueScenarios(scenarios: readonly Scenario[]): Scenario[] {
  const byId = new Map<string, Scenario>();
  for (const scenario of scenarios) {
    if (scenario && typeof scenario.id === 'string' && !byId.has(scenario.id)) {
      byId.set(scenario.id, scenario);
    }
  }
  return [...byId.values()];
}

function requireCoordinate(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > 512 ||
    Array.from(value).some((character) => {
      const code = character.charCodeAt(0);
      return code < 0x20 || code === 0x7f;
    })
  ) {
    return null;
  }
  return value;
}
