import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateIdentity } from './identity';
import { signSourceLifecycleStatement, type SourceLifecycleState } from './sourceLifecycle';
import {
  clearSourceLifecycleObservations,
  fetchProtectedSourceLifecycle,
  getSourceLifecycleObservation,
  observeSourceLifecycle,
} from './sourceLifecycleObservation';

const SOURCE_URL = 'https://example.test/catalog/index.json';
const SOURCE_ID = 'acme/training';
const REVISION = 'r7';

async function signed(
  state: SourceLifecycleState,
  sequence: number,
  overrides: { successorUrl?: string; revision?: string } = {}
) {
  const identity = await generateIdentity();
  const statement = await signSourceLifecycleStatement({
    sourceId: SOURCE_ID,
    revision: overrides.revision ?? REVISION,
    publication: {
      state,
      sequence,
      ...(overrides.successorUrl ? { successorUrl: overrides.successorUrl } : {}),
    },
    identity,
  });
  return { identity, statement };
}

beforeEach(() => {
  clearSourceLifecycleObservations();
  vi.restoreAllMocks();
});

describe('source lifecycle observations', () => {
  it.each(['active', 'deprecated', 'withdrawn'] as const)(
    'records an unpinned %s statement as a source-address claim',
    async (state) => {
      const { statement } = await signed(state, 1);
      const observation = await observeSourceLifecycle({
        sourceUrl: SOURCE_URL,
        lifecyclePresent: true,
        lifecycleValue: statement,
        expectedSourceId: SOURCE_ID,
        expectedRevision: REVISION,
        observedAt: '2026-08-02T20:00:00.000Z',
      });

      expect(observation).toMatchObject({
        status: 'declared',
        state,
        claimBasis: 'source-address',
        sequence: 1,
        observedAt: '2026-08-02T20:00:00.000Z',
      });
    }
  );

  it('records a validated replacement pointer and rejects hostile statement shapes', async () => {
    const successorUrl = 'https://next.example.test/index.json?tenant=alpha';
    const { statement } = await signed('replaced', 2, { successorUrl });
    expect(
      await observeSourceLifecycle({
        sourceUrl: SOURCE_URL,
        lifecyclePresent: true,
        lifecycleValue: statement,
        expectedSourceId: SOURCE_ID,
        expectedRevision: REVISION,
      })
    ).toMatchObject({ status: 'declared', state: 'replaced', successorUrl });

    expect(
      await observeSourceLifecycle({
        sourceUrl: SOURCE_URL,
        lifecyclePresent: true,
        lifecycleValue: { ...statement, lifecycle: { state: 'replaced' } },
        expectedSourceId: SOURCE_ID,
        expectedRevision: REVISION,
      })
    ).toMatchObject({ status: 'invalid' });
  });

  it('uses an independently pinned key and rejects older or conflicting verified statements', async () => {
    const identity = await generateIdentity();
    const make = (state: SourceLifecycleState, sequence: number) =>
      signSourceLifecycleStatement({
        sourceId: SOURCE_ID,
        revision: REVISION,
        publication: { state, sequence },
        identity,
      });
    const withdrawn = await make('withdrawn', 4);
    const active = await make('active', 5);
    const replay = await make('deprecated', 3);
    const conflict = await make('deprecated', 5);

    const first = await observeSourceLifecycle({
      sourceUrl: SOURCE_URL,
      lifecyclePresent: true,
      lifecycleValue: withdrawn,
      expectedSourceId: SOURCE_ID,
      expectedRevision: REVISION,
      pinnedPublicKey: identity.publicKey,
    });
    expect(first).toMatchObject({
      status: 'declared',
      state: 'withdrawn',
      claimBasis: 'verified-publisher',
    });

    expect(
      await observeSourceLifecycle({
        sourceUrl: SOURCE_URL,
        lifecyclePresent: true,
        lifecycleValue: replay,
        expectedSourceId: SOURCE_ID,
        expectedRevision: REVISION,
        pinnedPublicKey: identity.publicKey,
      })
    ).toMatchObject({ status: 'invalid' });

    expect(
      await observeSourceLifecycle({
        sourceUrl: SOURCE_URL,
        lifecyclePresent: true,
        lifecycleValue: active,
        expectedSourceId: SOURCE_ID,
        expectedRevision: REVISION,
        pinnedPublicKey: identity.publicKey,
      })
    ).toMatchObject({ status: 'declared', state: 'active', sequence: 5 });

    expect(
      await observeSourceLifecycle({
        sourceUrl: SOURCE_URL,
        lifecyclePresent: true,
        lifecycleValue: conflict,
        expectedSourceId: SOURCE_ID,
        expectedRevision: REVISION,
        pinnedPublicKey: identity.publicKey,
      })
    ).toMatchObject({ status: 'invalid' });
  });

  it('treats disappearance after verified support as a downgrade but legacy absence as absent', async () => {
    expect(
      await observeSourceLifecycle({ sourceUrl: SOURCE_URL, lifecyclePresent: false })
    ).toMatchObject({ status: 'absent' });

    const { identity, statement } = await signed('withdrawn', 7);
    await observeSourceLifecycle({
      sourceUrl: SOURCE_URL,
      lifecyclePresent: true,
      lifecycleValue: statement,
      expectedSourceId: SOURCE_ID,
      expectedRevision: REVISION,
      pinnedPublicKey: identity.publicKey,
    });

    expect(
      await observeSourceLifecycle({ sourceUrl: SOURCE_URL, lifecyclePresent: false })
    ).toMatchObject({ status: 'invalid' });
  });

  it('keys equivalent URL spellings together while keeping mirrors separate', async () => {
    const { statement } = await signed('active', 1);
    await observeSourceLifecycle({
      sourceUrl: 'HTTPS://EXAMPLE.TEST:443/catalog/index.json#fragment',
      lifecyclePresent: true,
      lifecycleValue: statement,
      expectedSourceId: SOURCE_ID,
      expectedRevision: REVISION,
    });

    expect(getSourceLifecycleObservation(SOURCE_URL)?.state).toBe('active');
    expect(
      getSourceLifecycleObservation('https://mirror.example.test/catalog/index.json')
    ).toBeUndefined();
  });

  it('does not replace the last observation on protected sidecar transport failure', async () => {
    const { statement } = await signed('active', 1);
    await observeSourceLifecycle({
      sourceUrl: SOURCE_URL,
      lifecyclePresent: true,
      lifecycleValue: statement,
      expectedSourceId: SOURCE_ID,
      expectedRevision: REVISION,
    });
    const before = getSourceLifecycleObservation(SOURCE_URL);

    const result = await fetchProtectedSourceLifecycle({
      sourceUrl: SOURCE_URL,
      expectedSourceId: SOURCE_ID,
      expectedRevision: REVISION,
      fetchFn: vi.fn(async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
    });

    expect(result).toEqual({ ok: false });
    expect(getSourceLifecycleObservation(SOURCE_URL)).toBe(before);
  });
});
