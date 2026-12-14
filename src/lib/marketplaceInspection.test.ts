import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarketplaceEntry, MarketplaceSource } from '@/lib/marketplace';
import type { ImportInspection } from '@/lib/storage';
import type { Scenario } from '@/types/scenario';

const calls: string[] = [];
const mocks = vi.hoisted(() => ({
  resolveContentOrThrow: vi.fn(),
  inspectImport: vi.fn(),
}));

vi.mock('@/lib/marketplace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/marketplace')>()),
  resolveContentOrThrow: mocks.resolveContentOrThrow,
}));

vi.mock('@/lib/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage')>()),
  inspectImport: mocks.inspectImport,
}));

import { inspectMarketplaceEntryScenario } from './marketplaceInspection';

const source: MarketplaceSource = {
  id: 'source/exact',
  name: 'Exact Source',
  trust: 'org',
};

const scenario: Scenario = {
  id: 'published-id',
  version: '2.0',
  meta: {
    title: 'Hidden structure',
    created: '2026-01-01T00:00:00.000Z',
    modified: '2026-01-01T00:00:00.000Z',
  },
  nodes: [],
  edges: [],
};

const entry: MarketplaceEntry = {
  id: 'entry-id',
  title: 'Safe listing title',
  tags: [],
  source: source.id,
  contentUrl: 'https://example.com/hidden.cynario',
};

function passedInspection(): Extract<ImportInspection, { ok: true }> {
  return {
    ok: true,
    scenario: { ...scenario, id: 'sanitized-id' },
    summary: {
      title: scenario.meta.title,
      nodes: 0,
      edges: 0,
      outcomes: 0,
      variables: 0,
      gatedChoices: 0,
      contentTypes: [],
      estimatedMinutes: 1,
    },
    checks: [],
    source: 'from Exact Source',
  };
}

beforeEach(() => {
  calls.length = 0;
  mocks.resolveContentOrThrow.mockReset().mockImplementation(async () => {
    calls.push('resolve');
    return scenario;
  });
  mocks.inspectImport.mockReset().mockImplementation(() => {
    calls.push('inspect');
    return passedInspection();
  });
});

describe('inspectMarketplaceEntryScenario', () => {
  it('always resolves verified content before crossing the import inspection boundary', async () => {
    const result = await inspectMarketplaceEntryScenario(entry, source);

    expect(calls).toEqual(['resolve', 'inspect']);
    expect(mocks.resolveContentOrThrow).toHaveBeenCalledWith(entry, source);
    expect(mocks.inspectImport).toHaveBeenCalledWith(
      JSON.stringify({ scenario }),
      'from Exact Source'
    );
    expect(result).toMatchObject({ status: 'ready', scenario: { id: 'sanitized-id' } });
  });

  it('returns unavailable without attempting to inspect absent content', async () => {
    mocks.resolveContentOrThrow.mockImplementationOnce(async () => {
      calls.push('resolve');
      return null;
    });

    await expect(inspectMarketplaceEntryScenario(entry, source)).resolves.toEqual({
      status: 'unavailable',
    });
    expect(calls).toEqual(['resolve']);
    expect(mocks.inspectImport).not.toHaveBeenCalled();
  });

  it('returns the import refusal as a discriminated result', async () => {
    mocks.inspectImport.mockImplementationOnce(() => {
      calls.push('inspect');
      return {
        ok: false,
        verdictTitle: 'Refused structure',
        verdictBody: 'The structure did not pass inspection.',
        detail: 'bad shape',
        checks: [],
        source: 'from Exact Source',
      } satisfies ImportInspection;
    });

    const result = await inspectMarketplaceEntryScenario(entry, source);
    expect(result).toMatchObject({
      status: 'refused',
      inspection: { verdictTitle: 'Refused structure' },
    });
  });
});
