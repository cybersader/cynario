import { describe, expect, it } from 'vitest';
import type { Scenario } from '@/types/scenario';
import {
  PLAYER_TEST_TICKET_FORMAT,
  createPlayerUrl,
  issueBuilderTestLaunch,
  parsePlayerLaunch,
  releaseBuilderTestLaunch,
  resolvePlayerExit,
  resolvePlayerRun,
  type PlayerOrigin,
  type StorageLike,
} from './playerLaunch';

class MemoryStorage implements StorageLike {
  readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

function cloneStorage(storage: MemoryStorage): MemoryStorage {
  const clone = new MemoryStorage();
  for (const [key, value] of storage.values) clone.setItem(key, value);
  return clone;
}

function scenario(id = 'scenario-1'): Scenario {
  return {
    id,
    version: '2',
    startNodeId: 'start',
    meta: {
      title: 'Origin contract',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
    },
    variables: [
      { id: 'score', label: 'Score', type: 'number', initial: 0 },
      { id: 'status', label: 'Status', type: 'enum', enumValues: ['ready', 'done'] },
    ],
    nodes: [
      {
        id: 'start',
        type: 'node',
        position: { x: 0, y: 0 },
        data: { title: 'Start', content: '', outputs: [] },
      },
      {
        id: 'middle',
        type: 'node',
        position: { x: 100, y: 0 },
        data: { title: 'Middle', content: '', outputs: [] },
      },
    ],
    edges: [],
  };
}

function search(url: string): string {
  return new URL(url, 'https://cynar.io').search;
}

describe('playerLaunch closed origin contract', () => {
  const origins: Array<[PlayerOrigin, string]> = [
    [{ kind: 'builder' }, '/builder?id=scenario-1'],
    [{ kind: 'scenarios' }, '/scenarios'],
    [{ kind: 'scenario-detail' }, '/scenarios/detail?id=scenario-1'],
    [{ kind: 'marketplace-browse' }, '/marketplace'],
    [
      { kind: 'marketplace-detail', sourceId: 'source/exact', entryId: 'entry exact' },
      '/scenario?source=source%2Fexact&id=entry+exact',
    ],
    [
      {
        kind: 'protected-shelf',
        savedId: 'scenario-1',
        entryId: 'protected-entry',
      },
      '/campaign?saved=scenario-1#entry=protected-entry',
    ],
    [{ kind: 'shared-import' }, '/scenarios'],
    [{ kind: 'direct' }, '/scenarios'],
  ];

  it.each(origins)('round-trips %j and constructs its internal exit', (origin, expectedExit) => {
    const url = new URL(createPlayerUrl('scenario-1', origin), 'https://cynar.io');
    const parsed = parsePlayerLaunch(url.search, url.hash);
    expect(parsed).toMatchObject({ version: 1, scenarioId: 'scenario-1', origin });
    expect(resolvePlayerExit(parsed.origin, scenario()).href).toBe(expectedExit);
  });

  it('never re-emits a registration from an old Player URL', () => {
    const launch = parsePlayerLaunch(
      '?launch=1&id=saved-copy&origin=protected&originSourceId=private-id',
      '#entry=scene'
    );
    expect(resolvePlayerExit(launch.origin).href).toBe('/campaign?saved=saved-copy#entry=scene');
  });

  it('keeps plain /player?id support with the direct fallback', () => {
    const parsed = parsePlayerLaunch('?id=scenario-1');
    expect(parsed).toEqual({
      version: null,
      scenarioId: 'scenario-1',
      origin: { kind: 'direct' },
      testTicketNonce: null,
      marketplaceAddComplete: false,
    });
    expect(resolvePlayerExit(parsed.origin, scenario()).href).toBe('/scenarios');
  });

  it('round-trips only the typed Marketplace add-complete notice', () => {
    const browse = parsePlayerLaunch(
      search(
        createPlayerUrl(
          'scenario-1',
          { kind: 'marketplace-browse' },
          {
            marketplaceAddComplete: true,
          }
        )
      )
    );
    expect(browse.marketplaceAddComplete).toBe(true);

    const scenarios = parsePlayerLaunch(
      search(createPlayerUrl('scenario-1', { kind: 'scenarios' }, { marketplaceAddComplete: true }))
    );
    expect(scenarios.marketplaceAddComplete).toBe(false);
    expect(
      parsePlayerLaunch('?launch=1&id=scenario-1&origin=marketplace&added=1&added=1')
        .marketplaceAddComplete
    ).toBe(false);
  });

  it('maps legacy from=builder only to a safe Builder exit', () => {
    const parsed = parsePlayerLaunch(
      '?id=scenario-1&from=builder&startNode=middle&testTicket=fake&returnTo=https://evil.test/'
    );
    expect(parsed.origin).toEqual({ kind: 'builder' });
    expect(parsed.testTicketNonce).toBeNull();
    expect(resolvePlayerExit(parsed.origin, scenario()).href).toBe('/builder?id=scenario-1');
    expect(resolvePlayerRun(parsed, scenario(), new MemoryStorage())).toEqual({
      mode: 'play',
      persistence: 'persisted',
      resultExport: 'enabled',
    });
  });

  it('ignores returnTo, arbitrary paths, external URLs, and unknown origins', () => {
    const parsed = parsePlayerLaunch(
      '?launch=1&id=scenario-1&origin=https%3A%2F%2Fevil.test&returnTo=%2Fbuilder%3Fid%3Dother&path=%2Fadmin'
    );
    expect(parsed.origin).toEqual({ kind: 'direct' });
    expect(resolvePlayerExit(parsed.origin, scenario()).href).toBe('/scenarios');
  });

  it('constructs invalid typed coordinates as direct instead of exposing a partial destination', () => {
    const malformed = createPlayerUrl('scenario-1', {
      kind: 'protected-shelf',
      visit: 'https://address.example/secret',
      entryId: 'entry',
    });
    expect(malformed).toBe(createPlayerUrl('scenario-1', { kind: 'direct' }));
    const url = new URL(malformed, 'https://app.example');
    expect(parsePlayerLaunch(url.search, url.hash).origin).toEqual({ kind: 'direct' });
  });

  it('fails closed on duplicate coordinates, malformed protected URLs, and oversized searches', () => {
    expect(
      parsePlayerLaunch(
        '?launch=1&id=scenario-1&origin=marketplace-detail&originSource=one&originSource=two&originEntry=e'
      ).origin
    ).toEqual({ kind: 'direct' });
    expect(
      parsePlayerLaunch(
        '?launch=1&id=scenario-1&origin=protected&originSource=javascript%3Aalert(1)&originEntry=e'
      ).origin
    ).toEqual({ kind: 'direct' });
    expect(parsePlayerLaunch(`?${'x'.repeat(5000)}`)).toEqual({
      version: null,
      scenarioId: null,
      origin: { kind: 'direct' },
      testTicketNonce: null,
      marketplaceAddComplete: false,
    });
  });

  it('fails closed when Scenario Home has no trustworthy loaded Scenario coordinate', () => {
    expect(resolvePlayerExit({ kind: 'scenario-detail' }, null)).toEqual({
      href: '/scenarios',
      label: 'Back to My scenarios',
      ariaLabel: 'Back to My scenarios',
    });
    expect(
      parsePlayerLaunch('?launch=1&id=scenario-1&origin=scenario-detail&origin=scenario-detail')
        .origin
    ).toEqual({ kind: 'direct' });
  });

  it('falls back to My scenarios when Builder has no loaded Scenario', () => {
    expect(resolvePlayerExit({ kind: 'builder' }, null)).toEqual({
      href: '/scenarios',
      label: 'Back to My scenarios',
      ariaLabel: 'Back to My scenarios',
    });
  });
});

describe('nonce-bound Builder test tickets', () => {
  it('releases the issuer copy after the first child clones the one-use ticket', () => {
    const issuerStorage = new MemoryStorage();
    const value = scenario();
    const url = issueBuilderTestLaunch(
      value,
      {
        startNodeId: 'middle',
        overrides: { score: '12', status: 'ready', unknown: 'drop', bad: Infinity },
      },
      issuerStorage
    );
    expect(url).not.toBeNull();

    const firstChildStorage = cloneStorage(issuerStorage);
    expect(releaseBuilderTestLaunch(url!, issuerStorage)).toBe(true);
    const secondChildStorage = cloneStorage(issuerStorage);
    const launch = parsePlayerLaunch(search(url!));

    expect(resolvePlayerRun(launch, value, firstChildStorage)).toEqual({
      mode: 'test',
      persistence: 'ephemeral',
      resultExport: 'disabled',
      startNodeId: 'middle',
      overrides: { score: 12, status: 'ready' },
    });
    expect(resolvePlayerRun(launch, value, secondChildStorage)).toEqual({
      mode: 'play',
      persistence: 'persisted',
      resultExport: 'enabled',
    });
  });

  it('fails closed for missing, malformed, wrong-version, mismatched, and invalid-start tickets', () => {
    const value = scenario();
    const cases: unknown[] = [
      null,
      '{bad json',
      JSON.stringify({ format: 'future-ticket/2', scenarioId: value.id, overrides: {} }),
      JSON.stringify({
        format: PLAYER_TEST_TICKET_FORMAT,
        scenarioId: 'another-scenario',
        overrides: {},
      }),
      JSON.stringify({
        format: PLAYER_TEST_TICKET_FORMAT,
        scenarioId: value.id,
        startNodeId: 'missing',
        overrides: {},
      }),
    ];

    for (const raw of cases) {
      const storage = new MemoryStorage();
      const nonce = crypto.randomUUID();
      if (typeof raw === 'string') storage.setItem(`cynario:player-test-ticket:${nonce}`, raw);
      const launch = parsePlayerLaunch(
        `?launch=1&id=${value.id}&origin=builder&testTicket=${encodeURIComponent(nonce)}`
      );
      expect(resolvePlayerRun(launch, value, storage)).toEqual({
        mode: 'play',
        persistence: 'persisted',
        resultExport: 'enabled',
      });
      expect(storage.getItem(`cynario:player-test-ticket:${nonce}`)).toBeNull();
    }
  });

  it('does not let startNode or Builder origin activate test mode without a valid ticket', () => {
    const launch = parsePlayerLaunch(
      '?launch=1&id=scenario-1&origin=builder&startNode=middle&testTicket=missing'
    );
    expect(resolvePlayerRun(launch, scenario(), new MemoryStorage())).toEqual({
      mode: 'play',
      persistence: 'persisted',
      resultExport: 'enabled',
    });
  });

  it('refuses to issue a ticket for a start Scene outside the bound Scenario', () => {
    expect(
      issueBuilderTestLaunch(scenario(), { startNodeId: 'other' }, new MemoryStorage())
    ).toBeNull();
  });
});
