/**
 * BUILD-2 source-management contract: add-by-URL (fail-closed), add-by-FILE
 * (the marketplace-as-file gate), the explicit trust-grant, and the trusted
 * browse gate. These exercise the ADDITIVE data-layer functions only — the
 * frozen fetch/verify/merge pipeline is untouched.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  addSource,
  addSourceFromUrl,
  classifySourceDocument,
  addSourceFromFile,
  parseSourceFile,
  setSourceTrust,
  setSourcePublicKey,
  setSourceLocalAlias,
  isTrusted,
  getAllSources,
  getSourceComposition,
  getActiveEquivalentSourceIds,
  resolveSourceInComposition,
  composeDeploySources,
  getTrustedSources,
  getAddedSources,
  getSourceEntries,
  getSourceEntriesResult,
  getOpenedMarketplaceEntry,
  getOpenedMarketplaceEntryContext,
  removeSource,
  getEntry,
  loadCatalog,
  fetchIndex,
  EXAMPLES_SOURCE,
  type MarketplaceSource,
} from './marketplace';
import {
  AES_GCM_TAG_BYTES,
  ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
  ENCRYPTED_MARKETPLACE_FORMAT,
  encodeBase64Url,
} from './encryptedMarketplace';
import { DEFAULT_ARGON2ID_PARAMETERS } from './encryptedMarketplaceArgon2';
import { __resetDeployConfigForTest, __setDeployConfigForTest } from './deployConfig';
import { generateIdentity } from './identity';
import { signSourceLifecycleStatement } from './sourceLifecycle';
import { resolveSourceName } from './sourceName';
import {
  clearSourceLifecycleObservations,
  getSourceLifecycleObservation,
} from './sourceLifecycleObservation';

afterEach(() => {
  localStorage.clear();
  clearSourceLifecycleObservations();
  __resetDeployConfigForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function protectedBootstrap(): Record<string, unknown> {
  return {
    format: ENCRYPTED_MARKETPLACE_FORMAT,
    sourceId: 'protected-training',
    revision: 'rev-1',
    rootSalt: encodeBase64Url(new Uint8Array(32)),
    keySlots: [
      {
        id: 'password-primary',
        kind: 'password',
        kdf: {
          algorithm: 'argon2id',
          ...DEFAULT_ARGON2ID_PARAMETERS,
          salt: encodeBase64Url(new Uint8Array(16)),
        },
        wrap: {
          algorithm: 'A256GCM',
          nonce: encodeBase64Url(new Uint8Array(12)),
          ciphertext: encodeBase64Url(new Uint8Array(32 + AES_GCM_TAG_BYTES)),
        },
      },
    ],
    catalog: {
      objectId: 'catalog-1',
      kind: 'catalog',
      url: 'objects/catalog-1.cynenc',
      plaintextSize: 32,
      ciphertextSize: 32 + AES_GCM_TAG_BYTES,
      ciphertextSha256: 'ab'.repeat(32),
      chunkSize: ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
      chunkCount: 1,
      noncePrefix: encodeBase64Url(new Uint8Array(8)),
    },
  };
}

// ── add-by-URL: fail-closed validation ──────────────────────────────────────
describe('addSource (URL) — fail-closed', () => {
  it('rejects a non-URL string', () => {
    expect(addSource('not a url')).toBeNull();
    expect(getAddedSources()).toHaveLength(0);
  });

  it('rejects a non-http(s) scheme', () => {
    expect(addSource('ftp://example.com/i.json')).toBeNull();
    expect(addSource('javascript:alert(1)')).toBeNull();
    expect(getAddedSources()).toHaveLength(0);
  });

  it('rejects an empty string', () => {
    expect(addSource('   ')).toBeNull();
  });

  it('adds a valid https URL as UNTRUSTED', () => {
    const s = addSource('https://example.com/index.json', 'Community');
    expect(s).not.toBeNull();
    expect(s!.trusted).toBe(false);
    expect(isTrusted(s!)).toBe(false);
    expect(getAddedSources()).toHaveLength(1);
  });

  it('refuses a duplicate URL', () => {
    addSource('https://example.com/index.json');
    expect(addSource('https://example.com/index.json')).toBeNull();
    expect(getAddedSources()).toHaveLength(1);
  });

  it('sets and clears a local alias without changing the required legacy fallback', () => {
    const source = addSource('https://example.com/index.json')!;
    const legacyName = source.name;

    expect(setSourceLocalAlias(source.id, '  My training shelf  ')).toBe(true);
    expect(getAddedSources()[0]).toMatchObject({
      name: legacyName,
      localAlias: 'My training shelf',
    });
    expect(resolveSourceName(getAddedSources()[0])).toEqual({
      displayName: 'My training shelf',
      authority: 'local-alias',
    });

    expect(setSourceLocalAlias(source.id, null)).toBe(true);
    expect(getAddedSources()[0].name).toBe(legacyName);
    expect(getAddedSources()[0]).not.toHaveProperty('localAlias');
  });

  it('rejects hostile aliases and managed IDs', () => {
    const source = addSource('https://example.com/index.json')!;
    expect(setSourceLocalAlias(source.id, '<script>rename</script>')).toBe(false);
    expect(setSourceLocalAlias('deploy-managed', 'Participant override')).toBe(false);
    expect(getAddedSources()[0]).not.toHaveProperty('localAlias');
  });
});

describe('canonical managed/user source composition', () => {
  it.each([
    ['HTTPS://EXAMPLE.COM:443/index.json#one', 'https://example.com/index.json#two', true],
    ['http://example.com:80/', 'http://EXAMPLE.com', true],
    ['https://example.com/a/../index.json', 'https://example.com/index.json', true],
    ['http://example.com/index.json', 'https://example.com/index.json', false],
    ['https://example.com/catalog', 'https://example.com/catalog/', false],
    ['https://example.com/index.json?a=1&b=2', 'https://example.com/index.json?b=2&a=1', false],
    ['https://example.com/index.json?channel=a', 'https://example.com/index.json?channel=b', false],
    ['https://mirror-a.example/index.json', 'https://mirror-b.example/index.json', false],
  ])('reconciles URL identities: %s <> %s', (managedUrl, userUrl, merges) => {
    const managed = composeDeploySources({
      sources: [{ type: 'url', id: 'managed', url: managedUrl }],
    });
    const user: MarketplaceSource = {
      id: 'src-user',
      name: 'User source',
      url: userUrl,
      trust: 'community',
      trusted: false,
    };
    const composition = getSourceComposition(managed, [user]);
    expect(composition.sources.map((source) => source.id)).toEqual(
      merges ? ['deploy-managed'] : ['deploy-managed', 'src-user']
    );
    expect(composition.diagnostics).toHaveLength(merges ? 1 : 0);
  });

  it('uses every managed field wholesale, preserves the hidden record, and fetches once', async () => {
    const persistedUser = {
      id: 'src-user',
      name: 'My custom name',
      sourceKind: 'protected',
      url: 'HTTPS://EXAMPLE.COM:443/index.json#mine',
      trust: 'community',
      trusted: false,
      note: 'My saved note',
      publicKey: 'ab'.repeat(32),
      integrityPolicy: 'signature-required',
    };
    localStorage.setItem('cynario_marketplace_sources', JSON.stringify([persistedUser]));
    const before = localStorage.getItem('cynario_marketplace_sources');
    const [managed] = composeDeploySources({
      sources: [
        {
          type: 'url',
          id: 'acme',
          url: 'https://example.com/index.json#managed',
          name: 'Organization catalog',
          sourceKind: 'marketplace',
          trust: 'org',
          note: 'Managed note',
          integrityPolicy: 'hash-required',
        },
      ],
    });

    const composition = getSourceComposition([managed], getAddedSources());
    expect(composition.sources).toEqual([
      expect.objectContaining({
        id: 'deploy-acme',
        url: 'https://example.com/index.json#managed',
        name: 'Organization catalog',
        operatorManagedName: 'Organization catalog',
        sourceKind: 'marketplace',
        trust: 'org',
        trusted: true,
        pinned: true,
        note: 'Managed note',
        integrityPolicy: 'hash-required',
      }),
    ]);
    expect(composition.sources[0].publicKey).toBeUndefined();
    expect(resolveSourceName(composition.sources[0])).toEqual({
      displayName: 'Organization catalog',
      authority: 'operator-managed',
    });
    expect(composition.sources[0]).not.toHaveProperty('localAlias');
    expect(composition.diagnostics).toEqual([
      {
        kind: 'managed-user-url-merge',
        effectiveSourceId: 'deploy-acme',
        hiddenUserSourceIds: ['src-user'],
        userCheckWasStricter: true,
      },
    ]);
    expect(localStorage.getItem('cynario_marketplace_sources')).toBe(before);

    const network = vi.fn(
      async () =>
        new Response(JSON.stringify({ entries: [{ id: 'one', title: 'One' }] }), { status: 200 })
    );
    vi.stubGlobal('fetch', network);
    expect(await loadCatalog(composition.sources)).toHaveLength(1);
    expect(network).toHaveBeenCalledTimes(1);
  });

  it('restores the untouched user record after unpinning and scopes equivalence to active merges', () => {
    const user: MarketplaceSource = {
      id: 'src-user',
      name: 'Mine',
      sourceKind: 'marketplace',
      url: 'https://example.com/index.json',
      trust: 'org',
      trusted: true,
      note: 'Mine before pinning',
      publicKey: 'ab'.repeat(32),
    };
    const [managed] = composeDeploySources({
      sources: [{ type: 'url', id: 'managed', url: 'HTTPS://EXAMPLE.COM:443/index.json#managed' }],
    });
    const pinned = getSourceComposition([managed], [user]);
    expect(resolveSourceInComposition('src-user', pinned)?.id).toBe('deploy-managed');
    expect(getActiveEquivalentSourceIds('deploy-managed', pinned)).toEqual([
      'deploy-managed',
      'src-user',
    ]);

    const unpinned = getSourceComposition([], [user]);
    expect(unpinned.sources).toEqual([user]);
    expect(resolveSourceInComposition('src-user', unpinned)).toBe(user);
    expect(resolveSourceInComposition('deploy-managed', unpinned)).toBeUndefined();
  });

  it('resolves a currently hidden user-qualified link through the effective managed source', async () => {
    localStorage.setItem(
      'cynario_marketplace_sources',
      JSON.stringify([
        {
          id: 'src-user',
          name: 'Mine',
          url: 'https://example.com/index.json#mine',
          trust: 'org',
          trusted: true,
        },
      ])
    );
    __setDeployConfigForTest({
      sources: [{ type: 'url', id: 'managed', url: 'HTTPS://EXAMPLE.COM:443/index.json#managed' }],
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ entries: [{ id: 'one', title: 'One' }] }), { status: 200 })
      )
    );

    expect(await getEntry('one', 'src-user')).toMatchObject({
      id: 'one',
      source: 'deploy-managed',
    });
  });

  it('uses canonical URL identity for new user duplicates and refuses active managed URLs', async () => {
    addSource('HTTPS://EXAMPLE.COM:443/index.json#one');
    expect(addSource('https://example.com/index.json#two')).toBeNull();
    expect(getAddedSources()).toHaveLength(1);

    localStorage.clear();
    __setDeployConfigForTest({
      sources: [{ type: 'url', id: 'managed', url: 'HTTPS://EXAMPLE.COM:443/index.json#managed' }],
    });
    const network = vi.fn();
    const result = await addSourceFromUrl(
      'https://example.com/index.json#mine',
      undefined,
      'community',
      network
    );
    expect(result).toEqual({
      ok: false,
      reason: 'Your organization already provides that source.',
    });
    expect(network).not.toHaveBeenCalled();
  });
});

describe('addSourceFromUrl — bounded format classification', () => {
  it('classifies the existing plaintext index formats', () => {
    expect(
      classifySourceDocument(
        JSON.stringify({ cynario: 'marketplace-index/1', entries: [{ id: 'a', title: 'A' }] })
      )
    ).toEqual({ ok: true, sourceKind: 'marketplace' });
    expect(classifySourceDocument(JSON.stringify([{ id: 'legacy', title: 'Legacy' }]))).toEqual({
      ok: true,
      sourceKind: 'marketplace',
    });
  });

  it('extracts a valid publisher identity only from marketplace-index/1 source metadata', () => {
    expect(
      classifySourceDocument(
        JSON.stringify({
          cynario: 'marketplace-index/1',
          source: {
            name: 'Training',
            trust: 'community',
            sourceId: 'acme/security-training',
            revision: 'Release:R7',
          },
          entries: [{ id: 'a', title: 'A' }],
        })
      )
    ).toEqual({
      ok: true,
      sourceKind: 'marketplace',
      publisherIdentity: {
        sourceId: 'acme/security-training',
        revision: 'Release:R7',
      },
      publisherSuggestedName: 'Training',
    });

    expect(
      classifySourceDocument(
        JSON.stringify({
          cynario: 'marketplace/1',
          source: { sourceId: 'ignored-file-format-field', revision: 'r1' },
          entries: [{ id: 'a', title: 'A' }],
        })
      )
    ).toEqual({ ok: true, sourceKind: 'marketplace' });
  });

  it('drops a hostile publisher name without rejecting an otherwise valid index', () => {
    expect(
      classifySourceDocument(
        JSON.stringify({
          cynario: 'marketplace-index/1',
          source: {
            name: `spoof${String.fromCodePoint(0x202e)}name`,
            sourceId: 'catalog',
            revision: 'r1',
          },
          entries: [{ id: 'a', title: 'A' }],
        })
      )
    ).toEqual({
      ok: true,
      sourceKind: 'marketplace',
      publisherIdentity: { sourceId: 'catalog', revision: 'r1' },
    });
  });

  it.each([
    { sourceId: 'catalog' },
    { revision: 'r1' },
    { sourceId: null, revision: 'r1' },
    { sourceId: 'catalog', revision: '   ' },
    { sourceId: 'x'.repeat(257), revision: 'r1' },
  ])('refuses an explicitly malformed marketplace-index identity: %j', (source) => {
    expect(
      classifySourceDocument(
        JSON.stringify({
          cynario: 'marketplace-index/1',
          source,
          entries: [{ id: 'a', title: 'A' }],
        })
      )
    ).toEqual({
      ok: false,
      reason: 'That source has an invalid published identity or revision.',
    });
  });

  it('stores publisher identity separately while preserving a fresh untrusted runtime id', async () => {
    const result = await addSourceFromUrl(
      'https://attacker.example/index.json',
      'Claimed Official',
      'community',
      async () =>
        new Response(
          JSON.stringify({
            cynario: 'marketplace-index/1',
            source: {
              name: 'Publisher Security Library',
              sourceId: 'official',
              revision: 'r1',
            },
            entries: [{ id: 'a', title: 'A' }],
          }),
          { status: 200 }
        )
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toMatchObject({
      name: 'attacker.example',
      localAlias: 'Claimed Official',
      publisherSuggestedName: 'Publisher Security Library',
      publisherSourceId: 'official',
      publisherRevision: 'r1',
      trusted: false,
      trust: 'community',
    });
    expect(resolveSourceName(result.source)).toEqual({
      displayName: 'Claimed Official',
      authority: 'local-alias',
    });
    expect(result.source.id).toMatch(/^src-/);
    expect(result.source.id).not.toBe('official');
    expect(getAddedSources()[0]).toMatchObject({
      id: result.source.id,
      publisherSourceId: 'official',
      publisherRevision: 'r1',
    });
  });

  it('keeps mirrors with the same publisher pair separate by URL and runtime id', async () => {
    const document = JSON.stringify({
      cynario: 'marketplace-index/1',
      source: { sourceId: 'training', revision: 'r7' },
      entries: [{ id: 'a', title: 'A' }],
    });
    const primary = await addSourceFromUrl(
      'https://publisher.example/index.json',
      undefined,
      'community',
      async () => new Response(document, { status: 200 })
    );
    const mirror = await addSourceFromUrl(
      'https://mirror.example/index.json',
      undefined,
      'community',
      async () => new Response(document, { status: 200 })
    );

    expect(primary.ok).toBe(true);
    expect(mirror.ok).toBe(true);
    if (!primary.ok || !mirror.ok) return;
    expect(primary.source.id).not.toBe(mirror.source.id);
    expect(getAddedSources()).toHaveLength(2);
    expect(getAddedSources().map((source) => source.publisherSourceId)).toEqual([
      'training',
      'training',
    ]);
  });

  it('validates and classifies an encrypted-marketplace/1 bootstrap as protected', () => {
    expect(classifySourceDocument(JSON.stringify(protectedBootstrap()))).toEqual({
      ok: true,
      sourceKind: 'protected',
    });
  });

  it('refuses unknown JSON shapes and unsupported discriminators without persisting them', async () => {
    const unknown = await addSourceFromUrl(
      'https://example.com/unknown.json',
      undefined,
      'community',
      async () =>
        new Response(JSON.stringify({ cynario: 'something-else/9', entries: [] }), { status: 200 })
    );
    expect(unknown.ok).toBe(false);
    expect(getAddedSources()).toEqual([]);
  });

  it('refuses an oversized response before buffering or persisting it', async () => {
    const result = await addSourceFromUrl(
      'https://example.com/huge.json',
      undefined,
      'community',
      async () => new Response('{}', { status: 200, headers: { 'content-length': '6000000' } })
    );
    expect(result).toEqual({
      ok: false,
      reason: 'That source could not be fetched within the size limit.',
    });
    expect(getAddedSources()).toEqual([]);
  });

  it('registers a protected source explicitly and keeps it out of the plaintext catalog', async () => {
    const result = await addSourceFromUrl(
      'https://training.example/bootstrap.json',
      'Protected Training',
      'community',
      async () => new Response(JSON.stringify(protectedBootstrap()), { status: 200 })
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toMatchObject({
      sourceKind: 'protected',
      trusted: false,
      url: 'https://training.example/bootstrap.json',
    });

    setSourceTrust(result.source.id, true);
    expect(getTrustedSources().some((source) => source.id === result.source.id)).toBe(false);
    const network = vi.fn(() => Promise.reject(new Error('protected source must not be fetched')));
    vi.stubGlobal('fetch', network);
    expect(await getSourceEntries(result.source)).toEqual([]);
    expect(await loadCatalog([result.source])).toEqual([]);
    expect(network).not.toHaveBeenCalled();
  });

  it('keeps legacy sources and strips malformed optional identity without dropping records', () => {
    localStorage.setItem(
      'cynario_marketplace_sources',
      JSON.stringify([
        {
          id: 'src-legacy',
          name: '  Legacy index  ',
          url: 'https://example.com/index.json',
          trust: 'community',
          trusted: true,
          publisherSuggestedName: '<script>spoof</script>',
          localAlias: `bidi${String.fromCodePoint(0x202e)}spoof`,
          operatorManagedName: 'x'.repeat(201),
        },
        {
          id: 'src-partial',
          name: 'Partial identity',
          url: 'https://partial.example/index.json',
          trust: 'community',
          publisherSourceId: 'catalog',
          publisherSuggestedName: '  Publisher Library  ',
          localAlias: '  My Library  ',
        },
        {
          id: 'src-invalid',
          name: 'Invalid identity',
          url: 'https://invalid.example/index.json',
          trust: 'org',
          publisherSourceId: 'catalog',
          publisherRevision: '   ',
        },
      ])
    );
    const persistedBeforeRead = localStorage.getItem('cynario_marketplace_sources');

    const sources = getAddedSources();
    expect(sources).toHaveLength(3);
    expect(sources[0]).toMatchObject({
      id: 'src-legacy',
      name: '  Legacy index  ',
      sourceKind: 'marketplace',
    });
    expect(sources[0]).not.toHaveProperty('publisherSuggestedName');
    expect(sources[0]).not.toHaveProperty('operatorManagedName');
    expect(sources[0]).not.toHaveProperty('localAlias');
    expect(sources[1]).toMatchObject({
      publisherSuggestedName: 'Publisher Library',
      localAlias: 'My Library',
    });
    expect(resolveSourceName(sources[1])).toEqual({
      displayName: 'My Library',
      authority: 'local-alias',
    });
    for (const source of sources) {
      expect(source).not.toHaveProperty('publisherSourceId');
      expect(source).not.toHaveProperty('publisherRevision');
    }
    expect(localStorage.getItem('cynario_marketplace_sources')).toBe(persistedBeforeRead);
  });
});

describe('fetchIndex — public cover projection', () => {
  const source = {
    id: 'remote',
    name: 'Remote',
    trust: 'community' as const,
    url: 'https://publisher.example/catalog/index.json',
  };

  it.each([
    [
      'legacy index without identity',
      {
        cynario: 'marketplace-index/1',
        source: { name: 'Legacy' },
        entries: [{ id: 'a', title: 'A' }],
      },
    ],
    [
      'index with a valid identity',
      {
        cynario: 'marketplace-index/1',
        source: { sourceId: 'acme/training', revision: 'r7' },
        entries: [{ id: 'a', title: 'A' }],
      },
    ],
    ['bare legacy array', [{ id: 'a', title: 'A' }]],
  ])('continues loading entries from a %s', async (_label, document) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(document), { status: 200 }))
    );

    expect(await fetchIndex(source)).toEqual([
      expect.objectContaining({ id: 'a', title: 'A', source: 'remote' }),
    ]);
  });

  it('fails closed when a fetched marketplace-index declares a malformed pair', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              cynario: 'marketplace-index/1',
              source: { sourceId: 'catalog' },
              entries: [{ id: 'a', title: 'A' }],
            }),
            { status: 200 }
          )
      )
    );

    expect(await fetchIndex(source)).toEqual([]);
  });

  it('retains entry and validated publisher pair from one opened snapshot generation', async () => {
    const persistedMetadataSource = {
      ...source,
      publisherSourceId: 'publisher',
      publisherRevision: 'add-time-r0',
    };
    const network = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            cynario: 'marketplace-index/1',
            source: { sourceId: 'publisher', revision: 'opened-r2' },
            entries: [{ id: 'a', title: 'A from R2' }],
          }),
          { status: 200 }
        )
    );
    vi.stubGlobal('fetch', network);

    await fetchIndex(persistedMetadataSource, { observeLifecycle: true });
    expect(getOpenedMarketplaceEntryContext('a', source.id)).toEqual({
      generation: expect.any(Number),
      entry: expect.objectContaining({ id: 'a', title: 'A from R2', source: source.id }),
      publisherIdentity: { sourceId: 'publisher', revision: 'opened-r2' },
    });
    expect(getOpenedMarketplaceEntry('a', source.id)?.title).toBe('A from R2');
    expect(network).toHaveBeenCalledTimes(1);
  });

  it('replaces snapshot generations atomically and clears entries plus identity after failure', async () => {
    const network = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            cynario: 'marketplace-index/1',
            source: { sourceId: 'publisher', revision: 'r1' },
            entries: [{ id: 'a', title: 'A from R1' }],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            cynario: 'marketplace-index/1',
            source: { sourceId: 'publisher', revision: 'r2' },
            entries: [{ id: 'b', title: 'B from R2' }],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    vi.stubGlobal('fetch', network);

    await fetchIndex(source, { observeLifecycle: true });
    expect(getOpenedMarketplaceEntryContext('a', source.id)?.publisherIdentity?.revision).toBe(
      'r1'
    );
    await fetchIndex(source, { observeLifecycle: true });
    expect(getOpenedMarketplaceEntryContext('a', source.id)).toBeUndefined();
    expect(getOpenedMarketplaceEntryContext('b', source.id)?.publisherIdentity?.revision).toBe(
      'r2'
    );
    await fetchIndex(source, { observeLifecycle: true });
    expect(getOpenedMarketplaceEntryContext('b', source.id)).toBeUndefined();
  });

  it('keeps a same-origin absolute passive-raster cover with a valid focal point', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              entries: [
                {
                  id: 'covered',
                  title: 'Covered',
                  thumbnail: { kind: 'video', ref: 'legacy.mp4' },
                  cover: {
                    url: 'https://publisher.example/assets/cover',
                    sha256: 'a'.repeat(64),
                    mimeType: 'image/webp',
                    focalPoint: { x: 0.2, y: 0.8 },
                  },
                },
              ],
            })
          )
      )
    );

    const entries = await fetchIndex(source);
    expect(entries[0].cover).toEqual({
      url: 'https://publisher.example/assets/cover',
      sha256: 'a'.repeat(64),
      mimeType: 'image/webp',
      focalPoint: { x: 0.2, y: 0.8 },
    });
    expect(entries[0].thumbnail).toEqual({ kind: 'video', ref: 'legacy.mp4' });
  });

  it.each([
    ['relative URL', { url: './cover.png', sha256: 'a'.repeat(64), mimeType: 'image/png' }],
    [
      'cross-origin URL',
      { url: 'https://cdn.example/cover.png', sha256: 'a'.repeat(64), mimeType: 'image/png' },
    ],
    [
      'unsupported SVG MIME',
      {
        url: 'https://publisher.example/cover.svg',
        sha256: 'a'.repeat(64),
        mimeType: 'image/svg+xml',
      },
    ],
    [
      'out-of-range focal point',
      {
        url: 'https://publisher.example/cover.png',
        sha256: 'a'.repeat(64),
        mimeType: 'image/png',
        focalPoint: { x: -1, y: 2 },
      },
    ],
    [
      'malformed hash',
      { url: 'https://publisher.example/cover.png', sha256: 'ABC', mimeType: 'image/png' },
    ],
  ])('omits a cover with %s while retaining the old entry', async (_label, cover) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              entries: [{ id: 'legacy', title: 'Legacy', thumbnail: { kind: 'image' }, cover }],
            })
          )
      )
    );

    const entries = await fetchIndex(source);
    expect(entries).toHaveLength(1);
    expect(entries[0].cover).toBeUndefined();
    expect(entries[0].thumbnail).toEqual({ kind: 'image' });
  });

  it('fetches indexes without credentials and refuses redirects or response-origin changes', async () => {
    const redirectFetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://cdn.example/index.json' },
        })
    );
    vi.stubGlobal('fetch', redirectFetch);
    expect(await fetchIndex(source)).toEqual([]);
    expect(redirectFetch).toHaveBeenCalledWith(
      source.url,
      expect.objectContaining({
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'manual',
      })
    );

    const changedOrigin = new Response(JSON.stringify({ entries: [{ id: 'a', title: 'A' }] }));
    Object.defineProperty(changedOrigin, 'url', {
      configurable: true,
      value: 'https://cdn.example/index.json',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => changedOrigin)
    );
    expect(await fetchIndex(source)).toEqual([]);
  });

  it('keeps old indexes with no cover byte-compatible and never promotes thumbnail to cover art', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify([
              { id: 'old', title: 'Old', thumbnail: { kind: 'image', ref: 'x.png' } },
            ])
          )
      )
    );

    const [entry] = await fetchIndex(source);
    expect(entry.cover).toBeUndefined();
    expect(entry.thumbnail).toEqual({ kind: 'image', ref: 'x.png' });
  });
});

describe('marketplace listing metadata parsing', () => {
  const metadataKeys = [
    'published',
    'updated',
    'durationMinutes',
    'categoryIds',
    'publisherTags',
    'featured',
  ] as const;

  it('keeps legacy remote indexes and file bundles free of newly invented fields', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ entries: [{ id: 'legacy', title: 'Legacy' }] }), {
            status: 200,
          })
      )
    );

    const [remote] = await fetchIndex({
      id: 'remote',
      name: 'Remote',
      trust: 'community',
      url: 'https://publisher.example/index.json',
    });
    const bundle = parseSourceFile(JSON.stringify([{ id: 'legacy', title: 'Legacy' }]));
    expect(bundle.ok).toBe(true);
    if (!bundle.ok) return;

    for (const entry of [remote, bundle.entries[0]]) {
      for (const key of metadataKeys) expect(entry).not.toHaveProperty(key);
    }
  });

  it('keeps valid optional metadata and drops malformed values without rejecting entries', async () => {
    const rawEntries = [
      {
        id: 'valid',
        title: 'Valid',
        published: '2026-07-01',
        updated: '2026-08-10',
        durationMinutes: 45,
        categoryIds: ['incident-response', 'tabletop'],
        publisherTags: ['crisis-comms', 'executive'],
        featured: true,
      },
      {
        id: 'malformed',
        title: 'Still readable',
        published: '2026-02-30',
        updated: 'not-a-date',
        durationMinutes: -1,
        categoryIds: 'incident-response',
        publisherTags: [1, null],
        featured: 'yes',
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ entries: rawEntries }), { status: 200 }))
    );

    const remote = await fetchIndex({
      id: 'remote',
      name: 'Remote',
      trust: 'community',
      url: 'https://publisher.example/index.json',
    });
    const bundle = parseSourceFile(JSON.stringify(rawEntries));
    expect(bundle.ok).toBe(true);
    if (!bundle.ok) return;

    for (const entries of [remote, bundle.entries]) {
      expect(entries).toHaveLength(2);
      expect(entries[0]).toMatchObject({
        published: '2026-07-01',
        updated: '2026-08-10',
        durationMinutes: 45,
        categoryIds: ['incident-response', 'tabletop'],
        publisherTags: ['crisis-comms', 'executive'],
        featured: true,
      });
      for (const key of metadataKeys) expect(entries[1]).not.toHaveProperty(key);
    }
  });

  it('drops calendar-valid but operationally absurd dates and durations per-field', () => {
    const rawEntries = [
      {
        id: 'absurd',
        title: 'Absurd bounds',
        published: '0000-01-01',
        updated: '9999-12-31',
        durationMinutes: 1e308,
      },
      {
        id: 'edges',
        title: 'Exact bounds survive',
        published: '2000-01-01',
        updated: '2100-12-31',
        durationMinutes: 10080,
      },
      {
        id: 'just-outside',
        title: 'One step outside each bound',
        published: '1999-12-31',
        updated: '2101-01-01',
        durationMinutes: 10081,
      },
    ];
    const bundle = parseSourceFile(JSON.stringify(rawEntries));
    expect(bundle.ok).toBe(true);
    if (!bundle.ok) return;

    expect(bundle.entries).toHaveLength(3);
    for (const entry of [bundle.entries[0], bundle.entries[2]]) {
      expect(entry).not.toHaveProperty('published');
      expect(entry).not.toHaveProperty('updated');
      expect(entry).not.toHaveProperty('durationMinutes');
    }
    expect(bundle.entries[1]).toMatchObject({
      published: '2000-01-01',
      updated: '2100-12-31',
      durationMinutes: 10080,
    });
  });
});

// ── add-by-FILE: the bundle gate (mirrors ImportModal manners) ───────────────
describe('parseSourceFile — the file gate', () => {
  it('rejects an empty file with a readable reason', () => {
    const r = parseSourceFile('');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/empty/i);
  });

  it('rejects non-JSON without throwing', () => {
    const r = parseSourceFile('{ not json');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/JSON/i);
  });

  it('rejects a shape with no entries array', () => {
    const r = parseSourceFile(JSON.stringify({ hello: 'world' }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/marketplace|entries/i);
  });

  it('rejects an oversized file', () => {
    const big = 'x'.repeat(5_000_001);
    const r = parseSourceFile(big);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/large/i);
  });

  it('rejects a bundle where every entry is malformed', () => {
    const r = parseSourceFile(JSON.stringify({ entries: [{ nope: 1 }, { title: 'no id' }] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/readable|id and a title/i);
  });

  it('accepts a full bundle and keeps only well-formed entries', () => {
    const r = parseSourceFile(
      JSON.stringify({
        cynario: 'marketplace/1',
        source: { name: 'Org Pack', trust: 'org', note: 'internal' },
        entries: [{ id: 'a', title: 'A', tags: ['x'] }, { bad: true }, { id: 'b', title: 'B' }],
      })
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.meta.name).toBe('Org Pack');
      expect(r.meta.publisherSuggestedName).toBe('Org Pack');
      expect(r.meta.trust).toBe('org');
      expect(r.entries).toHaveLength(2);
    }
  });

  it('accepts a bare array of entries', () => {
    const r = parseSourceFile(JSON.stringify([{ id: 'a', title: 'A' }]));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.entries).toHaveLength(1);
  });

  it('drops a hostile bundle suggestion and uses the safe file fallback', () => {
    const r = parseSourceFile(
      JSON.stringify({
        source: { name: `spoof${String.fromCodePoint(0x202e)}name` },
        entries: [{ id: 'a', title: 'A' }],
      }),
      'downloaded-training'
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.meta.name).toBe('downloaded-training');
    expect(r.meta).not.toHaveProperty('publisherSuggestedName');
  });

  it('never lets a file claim the official tier', () => {
    const r = parseSourceFile(
      JSON.stringify({
        source: { name: 'Fake', trust: 'official' },
        entries: [{ id: 'a', title: 'A' }],
      })
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.meta.trust).toBe('community');
  });

  it('preserves inline scenario content for a file bundle', () => {
    const r = parseSourceFile(
      JSON.stringify({
        entries: [{ id: 'a', title: 'A', content: { id: 'a', nodes: [], edges: [] } }],
      })
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.entries[0].content).toBeTruthy();
  });
});

describe('addSourceFromFile — persists an untrusted file source', () => {
  it('creates an untrusted source carrying its entries inline', async () => {
    const parsed = parseSourceFile(
      JSON.stringify({
        source: { name: 'Files', trust: 'org' },
        entries: [{ id: 'a', title: 'A' }],
      })
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const s = addSourceFromFile(parsed);
    expect(s).not.toBeNull();
    expect(s).toMatchObject({
      name: 'Files',
      publisherSuggestedName: 'Files',
      trusted: false,
    });
    expect(resolveSourceName(s!)).toEqual({
      displayName: 'Files',
      authority: 'publisher-suggested',
    });
    expect(s!.bundledEntries).toHaveLength(1);
    // entries are stamped with the new source id
    expect(s!.bundledEntries![0].source).toBe(s!.id);
    // and it survives a reload (persisted)
    expect(getAddedSources().find((x) => x.id === s!.id)?.bundledEntries).toHaveLength(1);
    // getSourceEntries serves the inline bundle (zero network)
    const entries = await getSourceEntries(getAddedSources()[0]);
    expect(entries).toHaveLength(1);
    expect(entries[0].source).toBe(s!.id);
  });

  it('a file-source entry requires trust and resolves by source-qualified coordinate', async () => {
    const parsed = parseSourceFile(
      JSON.stringify({
        source: { name: 'Files', trust: 'org' },
        entries: [{ id: 'file-only-entry', title: 'Only in the file' }],
      })
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const s = addSourceFromFile(parsed);
    expect(s).not.toBeNull();

    const viaCatalog = await loadCatalog();
    expect(viaCatalog.some((e) => e.id === 'file-only-entry')).toBe(true);

    // Guessing an id can never bypass the explicit source-trust gate.
    expect(await getEntry('file-only-entry')).toBeUndefined();
    expect(await getEntry('file-only-entry', s!.id)).toBeUndefined();

    setSourceTrust(s!.id, true);
    const qualified = await getEntry('file-only-entry', s!.id);
    expect(qualified?.source).toBe(s!.id);
    // A legacy id-only link remains valid when exactly one trusted source matches.
    expect((await getEntry('file-only-entry'))?.source).toBe(s!.id);
  });

  it('keeps colliding ids distinct and refuses an ambiguous legacy id-only link', async () => {
    const addFile = (name: string) => {
      const parsed = parseSourceFile(
        JSON.stringify({ source: { name, trust: 'org' }, entries: [{ id: 'same', title: name }] })
      );
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) throw new Error('fixture failed');
      const source = addSourceFromFile(parsed)!;
      setSourceTrust(source.id, true);
      return source;
    };
    const first = addFile('First');
    const second = addFile('Second');

    const catalog = await loadCatalog(getTrustedSources());
    expect(catalog.filter((entry) => entry.id === 'same')).toHaveLength(2);
    expect(await getEntry('same')).toBeUndefined();
    expect((await getEntry('same', first.id))?.title).toBe('First');
    expect((await getEntry('same', second.id))?.title).toBe('Second');
  });
});

// ── trust-grant persistence + the browse gate ───────────────────────────────
describe('trust grant — explicit, persisted, gates browse inclusion', () => {
  it('the built-in Examples source is always trusted', () => {
    expect(isTrusted(EXAMPLES_SOURCE)).toBe(true);
    expect(getTrustedSources().some((s) => s.id === EXAMPLES_SOURCE.id)).toBe(true);
  });

  it('an added source is excluded from trusted until granted, then included', () => {
    const s = addSource('https://example.com/index.json')!;
    expect(getTrustedSources().some((x) => x.id === s.id)).toBe(false);

    setSourceTrust(s.id, true);
    expect(getAddedSources().find((x) => x.id === s.id)?.trusted).toBe(true);
    expect(getTrustedSources().some((x) => x.id === s.id)).toBe(true);

    setSourceTrust(s.id, false);
    expect(getTrustedSources().some((x) => x.id === s.id)).toBe(false);
  });

  it('trust survives a reload (persisted to localStorage)', () => {
    const s = addSource('https://example.com/index.json')!;
    setSourceTrust(s.id, true);
    // simulate a fresh read
    expect(isTrusted(getAllSources().find((x) => x.id === s.id)!)).toBe(true);
  });

  it('setSourceTrust never elevates the built-in source out of band', () => {
    setSourceTrust(EXAMPLES_SOURCE.id, false);
    expect(isTrusted(EXAMPLES_SOURCE)).toBe(true);
  });

  it('removing a source drops it from trusted too', () => {
    const s = addSource('https://example.com/index.json')!;
    setSourceTrust(s.id, true);
    removeSource(s.id);
    expect(getAllSources().some((x) => x.id === s.id)).toBe(false);
  });
});

// ── setSourcePublicKey — the federation-era pin (the strong trust anchor) ───
describe('setSourcePublicKey — pin a publisher key on an added source', () => {
  const validKey = 'ab'.repeat(32); // 64 hex chars = 32 bytes

  it('pins a valid 64-hex-char key and it round-trips through getAllSources', () => {
    const s = addSource('https://example.com/index.json')!;
    expect(setSourcePublicKey(s.id, validKey)).toBe(true);
    expect(getAllSources().find((x) => x.id === s.id)?.publicKey).toBe(validKey);
  });

  it('lowercases + trims a valid key', () => {
    const s = addSource('https://example.com/index.json')!;
    expect(setSourcePublicKey(s.id, `  ${validKey.toUpperCase()}  `)).toBe(true);
    expect(getAllSources().find((x) => x.id === s.id)?.publicKey).toBe(validKey);
  });

  it('rejects a malformed key (wrong length / non-hex) and leaves the source unchanged', () => {
    const s = addSource('https://example.com/index.json')!;
    expect(setSourcePublicKey(s.id, 'not-hex')).toBe(false);
    expect(setSourcePublicKey(s.id, 'ab'.repeat(31))).toBe(false); // too short
    expect(getAllSources().find((x) => x.id === s.id)?.publicKey).toBeUndefined();
  });

  it('clears a pinned key when given null/empty', () => {
    const s = addSource('https://example.com/index.json')!;
    setSourcePublicKey(s.id, validKey);
    expect(setSourcePublicKey(s.id, null)).toBe(true);
    expect(getAllSources().find((x) => x.id === s.id)?.publicKey).toBeUndefined();
  });

  it('is a no-op on the built-in Examples source', () => {
    expect(setSourcePublicKey(EXAMPLES_SOURCE.id, validKey)).toBe(false);
  });

  it('is a no-op on an unknown id', () => {
    expect(setSourcePublicKey('does-not-exist', validKey)).toBe(false);
  });

  it('is a no-op on a deploy-pinned source id', () => {
    expect(setSourcePublicKey('deploy-0', validKey)).toBe(false);
  });
});

describe('plain source lifecycle snapshots', () => {
  it('replaces active → withdrawn → active, detects verified disappearance, and preserves it on failure', async () => {
    const identity = await generateIdentity();
    const lifecycle = async (state: 'active' | 'withdrawn', sequence: number) =>
      signSourceLifecycleStatement({
        sourceId: 'acme/training',
        revision: 'r7',
        publication: { state, sequence },
        identity,
      });
    const documents = [
      await lifecycle('active', 1),
      await lifecycle('withdrawn', 2),
      await lifecycle('active', 3),
      undefined,
    ].map((statement) =>
      JSON.stringify({
        cynario: 'marketplace-index/1',
        source: {
          name: 'Acme',
          trust: 'org',
          sourceId: 'acme/training',
          revision: 'r7',
          ...(statement ? { lifecycle: statement } : {}),
        },
        entries: [{ id: 'entry', title: 'Entry' }],
      })
    );
    const fetchMock = vi.fn(async () => {
      const next = documents.shift();
      if (next === undefined) throw new Error('offline');
      return new Response(next, { status: 200, headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const source: MarketplaceSource = {
      id: 'source-acme',
      name: 'Acme',
      url: 'https://example.test/index.json',
      trust: 'org',
      trusted: true,
      publicKey: identity.publicKey,
    };

    const states: Array<string | undefined> = [];
    const stamps: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      const result = await getSourceEntriesResult(source, { observeLifecycle: true });
      expect(result.ok).toBe(true);
      states.push(result.lifecycleObservation?.state ?? result.lifecycleObservation?.status);
      stamps.push(result.lifecycleObservation!.observedAt);
      expect(getOpenedMarketplaceEntry('entry', source.id)?.title).toBe('Entry');
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    expect(states).toEqual(['active', 'withdrawn', 'active', 'invalid']);
    expect(new Set(stamps).size).toBe(4);

    const beforeFailure = getSourceLifecycleObservation(source.url);
    const failed = await getSourceEntriesResult(source, { observeLifecycle: true });
    expect(failed.ok).toBe(false);
    expect(getSourceLifecycleObservation(source.url)).toBe(beforeFailure);
    expect(getOpenedMarketplaceEntry('entry', source.id)).toBeUndefined();
  });

  it('does not update observations unless the caller opts in', async () => {
    const identity = await generateIdentity();
    const statement = await signSourceLifecycleStatement({
      sourceId: 'acme/training',
      revision: 'r7',
      publication: { state: 'withdrawn', sequence: 1 },
      identity,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              cynario: 'marketplace-index/1',
              source: {
                name: 'Acme',
                trust: 'org',
                sourceId: 'acme/training',
                revision: 'r7',
                lifecycle: statement,
              },
              entries: [{ id: 'entry', title: 'Entry' }],
            }),
            { status: 200 }
          )
      )
    );
    const source: MarketplaceSource = {
      id: 'source-acme',
      name: 'Acme',
      url: 'https://example.test/index.json',
      trust: 'org',
      trusted: true,
      publicKey: identity.publicKey,
    };

    expect((await getSourceEntries(source)).length).toBe(1);
    expect(getSourceLifecycleObservation(source.url)).toBeUndefined();
  });
});

it.each([{ format: 'foreign' }, { format: 42 }, { cynario: 'other/1' }])(
  'refuses the same explicit foreign discriminator in both import flows',
  async (discriminator) => {
    const { parseSourceFile, classifySourceDocument } = await import('./marketplace');
    const doc = JSON.stringify({ ...discriminator, entries: [{ id: 'x', title: 'X' }] });
    const refusal = classifySourceDocument(doc);
    expect(refusal.ok).toBe(false);
    expect(parseSourceFile(doc)).toEqual(refusal);
  }
);

it('propagates refused writes for URL add, rename, trust, key and removal without mutating stored data', async () => {
  const m = await import('./marketplace');
  const existing = m.addSource('https://storage.example/old')!;
  const raw = localStorage.getItem('cynario_marketplace_sources');
  const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('quota', 'QuotaExceededError');
  });
  try {
    const f = vi.fn();
    expect(
      await m.addSourceFromUrl('https://storage.example/new', undefined, 'community', async () =>
        Response.json({ entries: [] })
      )
    ).toMatchObject({ ok: false, reason: "Not added: this device's storage is full" });
    expect(m.setSourceLocalAlias(existing.id, 'New', f)).toBe(false);
    expect(m.setSourceTrust(existing.id, true, f)).toBe(false);
    expect(m.setSourcePublicKey(existing.id, 'aa'.repeat(32), f)).toBe(false);
    expect(m.removeSource(existing.id, f)).toBe(false);
    expect(f.mock.calls).toEqual(Array(4).fill(["this device's storage is full"]));
    expect(localStorage.getItem('cynario_marketplace_sources')).toBe(raw);
  } finally {
    spy.mockRestore();
  }
});
