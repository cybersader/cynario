import { beforeEach, describe, expect, it } from 'vitest';
import type { Scenario } from '@/types/scenario';
import { createScenario } from './storage';
import { createScenarioImportRevision, saveScenarioImportRevision } from './scenarioImportRevision';
import { createScenarioOrigin, saveScenarioOrigin } from './scenarioOrigin';
import { saveScenarioProvenance, type ProtectedScenarioProvenance } from './scenarioProvenance';
import { selectPlainSavedScenario, selectProtectedSavedScenario } from './savedScenarioSelection';

function scenario(id: string): Scenario {
  return { ...createScenario(id), id };
}

function plain(
  id: string,
  importedAt: string,
  options: {
    sourceId?: string;
    entryId?: string;
    relationship?: 'saved-copy' | 'fork';
    publisherSourceId?: string;
    publisherRevision?: string;
  } = {}
): Scenario {
  const item = scenario(id);
  const relationship = options.relationship ?? 'saved-copy';
  expect(
    saveScenarioOrigin(
      createScenarioOrigin({
        scenarioId: id,
        sourceId: options.sourceId ?? 'runtime-source',
        entryId: options.entryId ?? 'entry-one',
        relationship,
        importedAt,
        ...(relationship === 'fork' ? { derivedFromScenarioId: 'parent' } : {}),
      })
    )
  ).toBe(true);
  if (options.publisherSourceId && options.publisherRevision) {
    if (relationship === 'saved-copy') {
      expect(
        saveScenarioImportRevision(
          createScenarioImportRevision({
            scenarioId: id,
            sourceId: options.publisherSourceId,
            revision: options.publisherRevision,
          })
        )
      ).toBe(true);
    }
  }
  return item;
}

function protectedCopy(
  id: string,
  importedAt: string,
  options: Partial<ProtectedScenarioProvenance> = {}
): Scenario {
  const item = scenario(id);
  const record: ProtectedScenarioProvenance = {
    format: 'scenario-provenance/1',
    classification: 'protected-source',
    scenarioId: id,
    sourceUrl: 'https://protected.example/index.json',
    sourceId: 'publisher-source',
    revision: 'r1',
    originalScenarioId: 'published-scenario',
    importedAt,
    publisher: { status: 'unsigned' },
    ...options,
  };
  expect(saveScenarioProvenance(record)).toBe(true);
  return item;
}

beforeEach(() => localStorage.clear());

describe('deterministic plain saved-copy selection', () => {
  it('handles zero and one usable direct copy', () => {
    expect(
      selectPlainSavedScenario({ scenarios: [], sourceId: 'runtime-source', entryId: 'entry-one' })
    ).toBeNull();
    const only = plain('only', '2026-08-03T10:00:00.000Z');
    expect(
      selectPlainSavedScenario({
        scenarios: [only],
        sourceId: 'runtime-source',
        entryId: 'entry-one',
      })?.scenario.id
    ).toBe('only');
  });

  it('prefers an exact current opaque revision over a later local save', () => {
    const current = plain('current', '2026-08-01T00:00:00.000Z', {
      publisherSourceId: 'publisher',
      publisherRevision: 'opaque-current',
    });
    const later = plain('later', '2026-08-03T00:00:00.000Z', {
      publisherSourceId: 'publisher',
      publisherRevision: 'opaque-other',
    });

    const selected = selectPlainSavedScenario({
      scenarios: [later, current],
      sourceId: 'runtime-source',
      entryId: 'entry-one',
      currentPublisherIdentity: { sourceId: 'publisher', revision: 'opaque-current' },
    });
    expect(selected?.scenario.id).toBe('current');
    expect(selected?.revisionComparison).toBe('exact-current');
  });

  it('uses latest local importedAt then ascending local Scenario ID independent of input order', () => {
    const oldest = plain('z-old', '2026-08-01T00:00:00.000Z');
    const tieB = plain('b-tie', '2026-08-03T00:00:00.000Z');
    const tieA = plain('a-tie', '2026-08-03T00:00:00.000Z');

    for (const scenarios of [
      [oldest, tieB, tieA],
      [tieA, oldest, tieB],
      [tieB, tieA, oldest],
    ]) {
      expect(
        selectPlainSavedScenario({
          scenarios,
          sourceId: 'runtime-source',
          entryId: 'entry-one',
        })?.scenario.id
      ).toBe('a-tie');
    }
  });

  it('does not let a missing body mask another usable direct copy', () => {
    plain('missing-body', '2026-08-04T00:00:00.000Z');
    const present = plain('present', '2026-08-03T00:00:00.000Z');
    expect(
      selectPlainSavedScenario({
        scenarios: [present],
        sourceId: 'runtime-source',
        entryId: 'entry-one',
      })?.scenario.id
    ).toBe('present');
  });

  it('accepts currently proven equivalent runtime coordinates without rewriting history', () => {
    const hidden = plain('hidden-user-copy', '2026-08-03T00:00:00.000Z', {
      sourceId: 'src-user',
    });
    expect(
      selectPlainSavedScenario({
        scenarios: [hidden],
        sourceId: 'deploy-acme',
        entryId: 'entry-one',
        equivalentSourceIds: ['src-user'],
      })?.origin.sourceId
    ).toBe('src-user');
  });

  it('excludes forks and unrelated entries', () => {
    const fork = plain('fork', '2026-08-04T00:00:00.000Z', { relationship: 'fork' });
    const unrelated = plain('unrelated', '2026-08-03T00:00:00.000Z', {
      entryId: 'other-entry',
    });
    expect(
      selectPlainSavedScenario({
        scenarios: [fork, unrelated],
        sourceId: 'runtime-source',
        entryId: 'entry-one',
      })
    ).toBeNull();
  });

  it('keeps missing or publisher-source-mismatched lineage playable but revision-silent', () => {
    const legacy = plain('legacy', '2026-08-03T00:00:00.000Z');
    const mismatch = plain('mismatch', '2026-08-04T00:00:00.000Z', {
      publisherSourceId: 'other-publisher',
      publisherRevision: 'same-text',
    });
    const selected = selectPlainSavedScenario({
      scenarios: [legacy, mismatch],
      sourceId: 'runtime-source',
      entryId: 'entry-one',
      currentPublisherIdentity: { sourceId: 'publisher', revision: 'same-text' },
    });
    expect(selected?.scenario.id).toBe('mismatch');
    expect(selected?.revisionComparison).toBeNull();
  });
});

describe('deterministic protected saved-copy selection', () => {
  it('prefers exact current revision, otherwise latest local import, then ascending ID', () => {
    const current = protectedCopy('current', '2026-08-01T00:00:00.000Z', {
      revision: 'current-revision',
    });
    const later = protectedCopy('later', '2026-08-03T00:00:00.000Z', {
      revision: 'other-revision',
    });
    const exact = selectProtectedSavedScenario({
      scenarios: [later, current],
      sourceUrl: 'https://protected.example/index.json',
      originalScenarioId: 'published-scenario',
      currentPublisherIdentity: { sourceId: 'publisher-source', revision: 'current-revision' },
    });
    expect(exact?.scenario.id).toBe('current');

    const tieB = protectedCopy('b-tie', '2026-08-04T00:00:00.000Z', { revision: 'r2' });
    const tieA = protectedCopy('a-tie', '2026-08-04T00:00:00.000Z', { revision: 'r3' });
    const fallback = selectProtectedSavedScenario({
      scenarios: [tieB, later, tieA],
      sourceUrl: 'https://protected.example/index.json',
      originalScenarioId: 'published-scenario',
      currentPublisherIdentity: { sourceId: 'publisher-source', revision: 'not-saved' },
    });
    expect(fallback?.scenario.id).toBe('a-tie');
  });

  it('keeps a prior-revision direct copy selected when the current revision changes', () => {
    const prior = protectedCopy('prior', '2026-08-03T00:00:00.000Z', { revision: 'r1' });
    const selected = selectProtectedSavedScenario({
      scenarios: [prior],
      sourceUrl: 'https://protected.example/index.json',
      originalScenarioId: 'published-scenario',
      currentPublisherIdentity: { sourceId: 'publisher-source', revision: 'r2' },
    });
    expect(selected?.scenario.id).toBe('prior');
    expect(selected?.revisionComparison).toBe('different');
  });

  it('normalizes source URLs, excludes derived duplicates, and skips missing bodies', () => {
    protectedCopy('missing-body', '2026-08-05T00:00:00.000Z');
    const derived = protectedCopy('derived', '2026-08-04T00:00:00.000Z', {
      derivedFromScenarioId: 'parent',
    });
    const direct = protectedCopy('direct', '2026-08-03T00:00:00.000Z');
    const selected = selectProtectedSavedScenario({
      scenarios: [derived, direct],
      sourceUrl: 'https://protected.example:443/index.json',
      originalScenarioId: 'published-scenario',
    });
    expect(selected?.scenario.id).toBe('direct');
  });

  it('preserves the existing protected-format safe-text compatibility floor', () => {
    const opaqueSourceId = 'publisher‮source';
    const current = protectedCopy('current', '2026-08-03T00:00:00.000Z', {
      sourceId: opaqueSourceId,
      revision: 'opaque-r1',
    });
    const selected = selectProtectedSavedScenario({
      scenarios: [current],
      sourceUrl: 'https://protected.example/index.json',
      originalScenarioId: 'published-scenario',
      currentPublisherIdentity: { sourceId: opaqueSourceId, revision: 'opaque-r1' },
    });
    expect(selected?.scenario.id).toBe('current');
    expect(selected?.revisionComparison).toBe('exact-current');
  });

  it('does not compare opaque revisions across publisher source IDs', () => {
    const prior = protectedCopy('prior', '2026-08-03T00:00:00.000Z', {
      sourceId: 'old-source-id',
      revision: 'same-revision-text',
    });
    const selected = selectProtectedSavedScenario({
      scenarios: [prior],
      sourceUrl: 'https://protected.example/index.json',
      originalScenarioId: 'published-scenario',
      currentPublisherIdentity: {
        sourceId: 'new-source-id',
        revision: 'same-revision-text',
      },
    });
    expect(selected?.scenario.id).toBe('prior');
    expect(selected?.revisionComparison).toBeNull();
  });
});
