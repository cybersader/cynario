import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createSampleScenario } from './sampleScenario';
import { generateIdentity, type Identity } from './identity';
import {
  decodeBase64Url,
  decryptMarketplaceObject,
  encodeBase64Url,
  encryptMarketplaceObject,
  sha256BytesHex,
  unwrapCatalogRootKey,
  type EncryptedMarketplaceBootstrap,
} from './encryptedMarketplace';
import {
  normalizeMarketplacePassphrase,
  type Argon2idDeriver,
  type MarketplaceCryptoWorkerLike,
  type MarketplaceCryptoWorkerRequest,
} from './encryptedMarketplaceArgon2';
import {
  publishProtectedSource,
  type EncryptedMarketplaceCatalog,
  type ProtectedPublishResult,
} from './encryptedMarketplacePublish';
import {
  EncryptedCampaignConsumerError,
  encryptedCampaignScenarioCover,
  inspectEncryptedCampaignScenario,
  normalizeEncryptedCampaignSourceUrl,
  openEncryptedCampaign,
  prepareEncryptedCampaign,
  restorePreparedEncryptedCampaign,
  unlockPreparedEncryptedCampaign,
} from './encryptedMarketplaceConsumer';
import {
  rememberCampaignUnlock,
  restoreRememberedCampaignUnlock,
} from './encryptedMarketplaceRemember';

const BASE_URL = 'https://campaign.example/protected';
const SOURCE_URL = `${BASE_URL}/index.json`;
const PASSPHRASE = 'correct horse battery staple';
const SOURCE_ID = 'campaign.consumer.test';
const REVISION = '2026-07-r1';
const globals = globalThis as { indexedDB?: IDBFactory };
const originalIndexedDb = globals.indexedDB;

beforeEach(() => {
  globals.indexedDB = new IDBFactory();
});

afterAll(() => {
  globals.indexedDB = originalIndexedDb;
});

const fastDeriver: Argon2idDeriver = async ({ passphrase, salt }) => {
  const password = normalizeMarketplacePassphrase(passphrase);
  const input = new Uint8Array(password.byteLength + salt.byteLength);
  input.set(password);
  input.set(salt, password.byteLength);
  password.fill(0);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', input));
};

class FastWorker implements MarketplaceCryptoWorkerLike {
  private readonly messages = new Set<(event: { data: unknown }) => void>();
  private readonly errors = new Set<(event: { preventDefault?: () => void }) => void>();
  private readonly messageErrors = new Set<(event: { preventDefault?: () => void }) => void>();
  readonly terminate = vi.fn();

  postMessage(message: MarketplaceCryptoWorkerRequest): void {
    void fastDeriver({
      passphrase: message.passphrase,
      salt: new Uint8Array(message.salt),
      parameters: message.parameters,
    }).then((key) => {
      for (const listener of this.messages) {
        listener({
          data: {
            type: 'derive-argon2id-result',
            requestId: message.requestId,
            key: new Uint8Array(key).buffer,
          },
        });
      }
    });
  }

  addEventListener(
    type: 'message' | 'error' | 'messageerror',
    listener:
      | ((event: { data: unknown }) => void)
      | ((event: { preventDefault?: () => void }) => void)
  ): void {
    if (type === 'message') this.messages.add(listener as (event: { data: unknown }) => void);
    else if (type === 'error') this.errors.add(listener as () => void);
    else this.messageErrors.add(listener as () => void);
  }

  removeEventListener(
    type: 'message' | 'error' | 'messageerror',
    listener:
      | ((event: { data: unknown }) => void)
      | ((event: { preventDefault?: () => void }) => void)
  ): void {
    if (type === 'message') this.messages.delete(listener as (event: { data: unknown }) => void);
    else if (type === 'error') this.errors.delete(listener as () => void);
    else this.messageErrors.delete(listener as () => void);
  }
}

function deterministicRandom(seed = 1): (length: number) => Uint8Array {
  let cursor = seed;
  return (length) => Uint8Array.from({ length }, () => cursor++ & 0xff);
}

function fixtureScenario() {
  const scenario = structuredClone(createSampleScenario());
  scenario.id = 'campaign-scenario-a';
  scenario.meta = {
    ...scenario.meta,
    title: 'Campaign Consumer Scenario',
    description: 'A protected end-to-end fixture.',
    tags: ['campaign-consumer'],
  };
  return scenario;
}

async function publishFixture(
  signed = true,
  randomSeed = 1
): Promise<{
  result: ProtectedPublishResult;
  identity: Identity | null;
}> {
  const identity = signed ? await generateIdentity() : null;
  const result = await publishProtectedSource(
    [fixtureScenario()],
    {
      id: SOURCE_ID,
      revision: REVISION,
      name: 'Campaign Consumer Test',
      trust: 'org',
      note: 'Protected fixture',
    },
    BASE_URL,
    {
      passphrase: PASSPHRASE,
      identity,
      keyId: identity ? 'campaign-test-key' : undefined,
      deriveArgon2id: fastDeriver,
      randomBytes: deterministicRandom(randomSeed),
    }
  );
  return { result, identity };
}

function resultFiles(result: ProtectedPublishResult): Map<string, string | Uint8Array> {
  return new Map(
    result.files.map((file) => [new URL(file.path, `${BASE_URL}/`).href, file.content] as const)
  );
}

function responseFor(url: string, content: string | Uint8Array, finalUrl = url): Response {
  const body = typeof content === 'string' ? content : new Uint8Array(content).buffer;
  const response = new Response(body, {
    status: 200,
    headers: {
      'content-type': typeof content === 'string' ? 'application/json' : 'application/octet-stream',
      'content-length': String(
        typeof content === 'string' ? new TextEncoder().encode(content).length : content.length
      ),
    },
  });
  Object.defineProperty(response, 'url', { value: finalUrl });
  return response;
}

function fixtureFetch(files: Map<string, string | Uint8Array>): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const content = files.get(url);
    if (content === undefined) {
      const missing = new Response('missing', { status: 404 });
      Object.defineProperty(missing, 'url', { value: url });
      return missing;
    }
    return responseFor(url, content);
  }) as typeof fetch;
}

async function rewriteFixture(
  result: ProtectedPublishResult,
  options: {
    scenarioText?: string;
    catalogMutator?: (catalog: EncryptedMarketplaceCatalog) => EncryptedMarketplaceCatalog;
    relativeUrls?: boolean;
  }
): Promise<Map<string, string | Uint8Array>> {
  const files = resultFiles(result);
  const rootKey = await unwrapCatalogRootKey(
    {
      sourceId: result.bootstrap.sourceId,
      passphrase: PASSPHRASE,
      slot: result.bootstrap.keySlots[0],
    },
    fastDeriver
  );
  try {
    const rootSalt = decodeBase64Url(result.bootstrap.rootSalt);
    const catalogDescriptor = result.bootstrap.catalog;
    const catalogCiphertext = files.get(catalogDescriptor.url);
    if (!(catalogCiphertext instanceof Uint8Array)) throw new Error('missing catalog fixture');
    const catalogPlaintext = await decryptMarketplaceObject({
      ciphertext: catalogCiphertext,
      plaintextSize: catalogDescriptor.plaintextSize,
      rootKey,
      rootSalt,
      identity: { sourceId: SOURCE_ID, objectId: catalogDescriptor.objectId, kind: 'catalog' },
      noncePrefix: decodeBase64Url(catalogDescriptor.noncePrefix),
    });
    let catalog = JSON.parse(
      new TextDecoder().decode(catalogPlaintext)
    ) as EncryptedMarketplaceCatalog;
    catalogPlaintext.fill(0);

    if (options.scenarioText !== undefined) {
      const scenarioDescriptor = catalog.objects[0];
      const encrypted = await encryptMarketplaceObject({
        plaintext: new TextEncoder().encode(options.scenarioText),
        rootKey,
        rootSalt,
        identity: {
          sourceId: scenarioDescriptor.sourceId,
          objectId: scenarioDescriptor.objectId,
          kind: scenarioDescriptor.kind,
        },
        noncePrefix: new Uint8Array(8).fill(0xa1),
      });
      files.set(scenarioDescriptor.url, encrypted.ciphertext);
      catalog = {
        ...catalog,
        objects: [
          {
            ...scenarioDescriptor,
            plaintextSize: encrypted.plaintextSize,
            ciphertextSize: encrypted.ciphertext.byteLength,
            ciphertextSha256: await sha256BytesHex(encrypted.ciphertext),
            chunkCount: encrypted.chunkCount,
            noncePrefix: encodeBase64Url(encrypted.noncePrefix),
          },
        ],
      };
    }

    if (options.catalogMutator) catalog = options.catalogMutator(catalog);
    if (options.relativeUrls) {
      catalog = {
        ...catalog,
        objects: catalog.objects.map((descriptor) => ({
          ...descriptor,
          url: new URL(descriptor.url).pathname.replace('/protected/', ''),
        })),
      };
    }

    const encryptedCatalog = await encryptMarketplaceObject({
      plaintext: new TextEncoder().encode(JSON.stringify(catalog)),
      rootKey,
      rootSalt,
      identity: { sourceId: SOURCE_ID, objectId: catalogDescriptor.objectId, kind: 'catalog' },
      noncePrefix: new Uint8Array(8).fill(0xb2),
    });
    files.set(catalogDescriptor.url, encryptedCatalog.ciphertext);
    const bootstrap: EncryptedMarketplaceBootstrap = {
      ...result.bootstrap,
      catalog: {
        ...catalogDescriptor,
        ...(options.relativeUrls ? { url: 'objects/catalog.cynenc' } : {}),
        plaintextSize: encryptedCatalog.plaintextSize,
        ciphertextSize: encryptedCatalog.ciphertext.byteLength,
        ciphertextSha256: await sha256BytesHex(encryptedCatalog.ciphertext),
        chunkCount: encryptedCatalog.chunkCount,
        noncePrefix: encodeBase64Url(encryptedCatalog.noncePrefix),
      },
      signature: undefined,
    };
    if (options.relativeUrls) {
      files.set(new URL('objects/catalog.cynenc', SOURCE_URL).href, encryptedCatalog.ciphertext);
      for (const descriptor of catalog.objects) {
        const original = result.catalog.objects.find(
          (item) => item.objectId === descriptor.objectId
        );
        if (original) {
          const content = files.get(original.url);
          if (content) files.set(new URL(descriptor.url, SOURCE_URL).href, content);
        }
      }
    }
    files.set(SOURCE_URL, JSON.stringify(bootstrap));
    return files;
  } finally {
    rootKey.fill(0);
  }
}

async function rewriteCatalogPlaintext(
  result: ProtectedPublishResult,
  plaintext: Uint8Array
): Promise<Map<string, string | Uint8Array>> {
  const files = resultFiles(result);
  const rawRootKey = await unwrapCatalogRootKey(
    {
      sourceId: result.bootstrap.sourceId,
      passphrase: PASSPHRASE,
      slot: result.bootstrap.keySlots[0],
    },
    fastDeriver
  );
  try {
    const encryptedCatalog = await encryptMarketplaceObject({
      plaintext,
      rootKey: rawRootKey,
      rootSalt: decodeBase64Url(result.bootstrap.rootSalt),
      identity: {
        sourceId: SOURCE_ID,
        objectId: result.bootstrap.catalog.objectId,
        kind: 'catalog',
      },
      noncePrefix: new Uint8Array(8).fill(0xc3),
    });
    const bootstrap: EncryptedMarketplaceBootstrap = {
      ...result.bootstrap,
      catalog: {
        ...result.bootstrap.catalog,
        plaintextSize: encryptedCatalog.plaintextSize,
        ciphertextSize: encryptedCatalog.ciphertext.byteLength,
        ciphertextSha256: await sha256BytesHex(encryptedCatalog.ciphertext),
        chunkCount: encryptedCatalog.chunkCount,
        noncePrefix: encodeBase64Url(encryptedCatalog.noncePrefix),
      },
      signature: undefined,
    };
    files.set(result.bootstrap.catalog.url, encryptedCatalog.ciphertext);
    files.set(SOURCE_URL, JSON.stringify(bootstrap));
    return files;
  } finally {
    rawRootKey.fill(0);
    plaintext.fill(0);
  }
}

async function rememberPublishedFixture(
  result: ProtectedPublishResult
): Promise<Awaited<ReturnType<typeof prepareEncryptedCampaign>>> {
  const files = resultFiles(result);
  const prepared = await prepareEncryptedCampaign(SOURCE_URL, { fetchFn: fixtureFetch(files) });
  const session = await unlockPreparedEncryptedCampaign(prepared, PASSPHRASE, {
    remember: true,
    fetchFn: fixtureFetch(files),
    createWorker: () => new FastWorker(),
  });
  expect(session.remembered).toBe(true);
  return prepared;
}

async function expectRememberedCapabilityPresent(): Promise<void> {
  await expect(
    restoreRememberedCampaignUnlock({
      sourceUrl: SOURCE_URL,
      sourceId: SOURCE_ID,
      revision: REVISION,
    })
  ).resolves.not.toBeNull();
}

async function expectRestoreFailurePreservesRemembered(
  prepared: Awaited<ReturnType<typeof prepareEncryptedCampaign>>,
  fetchFn: typeof fetch,
  expected: Record<string, unknown>
): Promise<void> {
  await expect(restorePreparedEncryptedCampaign(prepared, { fetchFn })).rejects.toMatchObject(
    expected
  );
  await expectRememberedCapabilityPresent();
}

describe('encrypted campaign source policy', () => {
  it.each([
    'https://user:pass@example.com/index.json',
    'https://example.com/index.json#password',
    'ftp://example.com/index.json',
    'http://example.com/index.json',
    `https://example.com/${'x'.repeat(2050)}`,
  ])('rejects unsafe bootstrap URL %s', (url) => {
    expect(() => normalizeEncryptedCampaignSourceUrl(url)).toThrow(EncryptedCampaignConsumerError);
  });

  it('allows HTTPS and explicit localhost/loopback HTTP development URLs', () => {
    expect(normalizeEncryptedCampaignSourceUrl('https://example.com/index.json')).toBe(
      'https://example.com/index.json'
    );
    expect(normalizeEncryptedCampaignSourceUrl('http://localhost:4360/index.json')).toBe(
      'http://localhost:4360/index.json'
    );
    expect(normalizeEncryptedCampaignSourceUrl('http://127.0.0.2/index.json')).toBe(
      'http://127.0.0.2/index.json'
    );
  });

  it('rejects catalog descriptors that resolve outside the pinned bootstrap origin', async () => {
    const { result } = await publishFixture(false);
    const bootstrap = {
      ...result.bootstrap,
      catalog: { ...result.bootstrap.catalog, url: 'https://evil.example/catalog.cynenc' },
    };
    const files = resultFiles(result);
    files.set(SOURCE_URL, JSON.stringify(bootstrap));
    await expect(
      prepareEncryptedCampaign(SOURCE_URL, { fetchFn: fixtureFetch(files) })
    ).rejects.toMatchObject({
      code: 'object-url-invalid',
    });
  });

  it('rejects redirects that leave the pinned source origin', async () => {
    const { result } = await publishFixture(false);
    const index = result.files.find((file) => file.path === 'index.json')?.content;
    if (typeof index !== 'string') throw new Error('missing index');
    const fetchFn = vi.fn(async () =>
      responseFor(SOURCE_URL, index, 'https://evil.example/index.json')
    ) as typeof fetch;
    await expect(prepareEncryptedCampaign(SOURCE_URL, { fetchFn })).rejects.toMatchObject({
      code: 'redirect-origin-mismatch',
    });
    expect(fetchFn).toHaveBeenCalledWith(
      SOURCE_URL,
      expect.objectContaining({ redirect: 'manual', credentials: 'omit' })
    );
  });
});

describe('encrypted campaign verification and decryption', () => {
  it('verifies an externally pinned signature before constructing the KDF Worker', async () => {
    const { result, identity } = await publishFixture(true);
    if (!identity) throw new Error('missing identity');
    const files = resultFiles(result);
    const bootstrap = JSON.parse(files.get(SOURCE_URL) as string) as EncryptedMarketplaceBootstrap;
    bootstrap.signature = { ...bootstrap.signature!, value: '00'.repeat(64) };
    files.set(SOURCE_URL, JSON.stringify(bootstrap));
    const createWorker = vi.fn(() => new FastWorker());

    await expect(
      openEncryptedCampaign(SOURCE_URL, PASSPHRASE, {
        publicKey: identity.publicKey,
        integrityPolicy: 'signature-required',
        fetchFn: fixtureFetch(files),
        createWorker,
      })
    ).rejects.toMatchObject({ code: 'signature-invalid' });
    expect(createWorker).not.toHaveBeenCalled();
  });

  it('reports signed bootstrap provenance honestly when no external key is pinned', async () => {
    const signed = await publishFixture(true);
    const signedPrepared = await prepareEncryptedCampaign(SOURCE_URL, {
      fetchFn: fixtureFetch(resultFiles(signed.result)),
    });
    expect(signedPrepared.provenance.status).toBe('unverified-signature');

    const unsigned = await publishFixture(false);
    const unsignedPrepared = await prepareEncryptedCampaign(SOURCE_URL, {
      fetchFn: fixtureFetch(resultFiles(unsigned.result)),
    });
    expect(unsignedPrepared.provenance.status).toBe('unsigned');
  });

  it('unlocks through the Worker, fetches only the catalog, then lazily inspects a scenario', async () => {
    const { result, identity } = await publishFixture(true);
    if (!identity) throw new Error('missing identity');
    const files = resultFiles(result);
    const fetchFn = fixtureFetch(files);
    const worker = new FastWorker();
    const prepared = await prepareEncryptedCampaign(SOURCE_URL, {
      publicKey: identity.publicKey,
      fetchFn,
    });
    expect(prepared.provenance).toMatchObject({
      status: 'verified-pinned-signature',
      publicKey: identity.publicKey,
      fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    const session = await unlockPreparedEncryptedCampaign(prepared, PASSPHRASE, {
      fetchFn,
      createWorker: () => worker,
    });

    expect(session.catalog.source.id).toBe(SOURCE_ID);
    expect(session.catalog.source.revision).toBe(REVISION);
    expect(
      encryptedCampaignScenarioCover(session, result.catalog.entries[0].ref.scenarioId)
    ).toBeNull();
    expect(session.rootKey.extractable).toBe(false);
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(fetchFn).toHaveBeenCalledTimes(2);

    const inspection = await inspectEncryptedCampaignScenario(
      session,
      result.catalog.entries[0].ref.scenarioId,
      { fetchFn }
    );
    expect(inspection.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('rejects a wrong password before fetching the encrypted catalog', async () => {
    const { result } = await publishFixture(false);
    const fetchFn = fixtureFetch(resultFiles(result));
    const prepared = await prepareEncryptedCampaign(SOURCE_URL, { fetchFn });
    await expect(
      unlockPreparedEncryptedCampaign(prepared, 'wrong password value', {
        fetchFn,
        createWorker: () => new FastWorker(),
      })
    ).rejects.toThrow();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('hashes exact catalog ciphertext before decrypting and rejects mismatch or truncation', async () => {
    const { result } = await publishFixture(false);
    const hashMismatch = resultFiles(result);
    const descriptor = result.bootstrap.catalog;
    const tampered = new Uint8Array(hashMismatch.get(descriptor.url) as Uint8Array);
    tampered[tampered.length - 1] ^= 1;
    hashMismatch.set(descriptor.url, tampered);
    const prepared = await prepareEncryptedCampaign(SOURCE_URL, {
      fetchFn: fixtureFetch(hashMismatch),
    });
    await expect(
      unlockPreparedEncryptedCampaign(prepared, PASSPHRASE, {
        fetchFn: fixtureFetch(hashMismatch),
        createWorker: () => new FastWorker(),
      })
    ).rejects.toMatchObject({ code: 'object-hash-mismatch' });

    const truncated = resultFiles(result);
    const original = truncated.get(descriptor.url) as Uint8Array;
    truncated.set(descriptor.url, original.subarray(0, original.length - 1));
    const preparedTruncated = await prepareEncryptedCampaign(SOURCE_URL, {
      fetchFn: fixtureFetch(truncated),
    });
    await expect(
      unlockPreparedEncryptedCampaign(preparedTruncated, PASSPHRASE, {
        fetchFn: fixtureFetch(truncated),
        createWorker: () => new FastWorker(),
      })
    ).rejects.toMatchObject({ code: 'byte-length-mismatch' });
  });

  it('does not persist a remembered capability until the catalog is fully verified', async () => {
    const globals = globalThis as { indexedDB?: IDBFactory };
    const originalIndexedDb = globals.indexedDB;
    globals.indexedDB = new IDBFactory();
    try {
      const { result } = await publishFixture(false);
      const files = resultFiles(result);
      const descriptor = result.bootstrap.catalog;
      const tampered = new Uint8Array(files.get(descriptor.url) as Uint8Array);
      tampered[tampered.length - 1] ^= 1;
      files.set(descriptor.url, tampered);
      const fetchFn = fixtureFetch(files);
      const prepared = await prepareEncryptedCampaign(SOURCE_URL, { fetchFn });

      await expect(
        unlockPreparedEncryptedCampaign(prepared, PASSPHRASE, {
          remember: true,
          fetchFn,
          createWorker: () => new FastWorker(),
        })
      ).rejects.toMatchObject({ code: 'object-hash-mismatch' });
      await expect(
        restoreRememberedCampaignUnlock({
          sourceUrl: SOURCE_URL,
          sourceId: SOURCE_ID,
          revision: REVISION,
        })
      ).resolves.toBeNull();
    } finally {
      globals.indexedDB = originalIndexedDb;
    }
  });

  it('rejects a decrypted catalog whose source revision does not match the bootstrap', async () => {
    const { result } = await publishFixture(false);
    const files = await rewriteFixture(result, {
      catalogMutator: (catalog) => ({
        ...catalog,
        source: { ...catalog.source, revision: 'different-revision' },
      }),
    });
    const prepared = await prepareEncryptedCampaign(SOURCE_URL, { fetchFn: fixtureFetch(files) });
    await expect(
      unlockPreparedEncryptedCampaign(prepared, PASSPHRASE, {
        fetchFn: fixtureFetch(files),
        createWorker: () => new FastWorker(),
      })
    ).rejects.toMatchObject({ code: 'catalog-mismatch' });
  });

  it('resolves relative catalog and scenario descriptors against the bootstrap origin', async () => {
    const { result } = await publishFixture(false);
    const files = await rewriteFixture(result, { relativeUrls: true });
    const fetchFn = fixtureFetch(files);
    const prepared = await prepareEncryptedCampaign(SOURCE_URL, { fetchFn });
    const session = await unlockPreparedEncryptedCampaign(prepared, PASSPHRASE, {
      fetchFn,
      createWorker: () => new FastWorker(),
    });
    const inspection = await inspectEncryptedCampaignScenario(
      session,
      result.catalog.entries[0].ref.scenarioId,
      { fetchFn }
    );
    expect(inspection.ok).toBe(true);
  });

  it('routes decrypted scenario text through inspectImport and fails closed on invalid content', async () => {
    const { result } = await publishFixture(false);
    const scenarioId = result.catalog.entries[0].ref.scenarioId;
    const files = await rewriteFixture(result, {
      scenarioText: JSON.stringify({ id: scenarioId, version: '999.0', nodes: [], edges: [] }),
    });
    const fetchFn = fixtureFetch(files);
    const prepared = await prepareEncryptedCampaign(SOURCE_URL, { fetchFn });
    const session = await unlockPreparedEncryptedCampaign(prepared, PASSPHRASE, {
      fetchFn,
      createWorker: () => new FastWorker(),
    });
    const inspection = await inspectEncryptedCampaignScenario(session, scenarioId, { fetchFn });
    expect(inspection.ok).toBe(false);
  });

  it('rejects decrypted scenario identity mismatch and undeclared entry selection', async () => {
    const { result } = await publishFixture(false);
    const files = await rewriteFixture(result, {
      scenarioText: JSON.stringify({
        ...fixtureScenario(),
        id: 'different-scenario-id',
      }),
    });
    const fetchFn = fixtureFetch(files);
    const prepared = await prepareEncryptedCampaign(SOURCE_URL, { fetchFn });
    const session = await unlockPreparedEncryptedCampaign(prepared, PASSPHRASE, {
      fetchFn,
      createWorker: () => new FastWorker(),
    });
    await expect(
      inspectEncryptedCampaignScenario(session, result.catalog.entries[0].ref.scenarioId, {
        fetchFn,
      })
    ).rejects.toMatchObject({ code: 'scenario-mismatch' });
    await expect(
      inspectEncryptedCampaignScenario(session, 'undeclared-scenario', { fetchFn })
    ).rejects.toMatchObject({ code: 'scenario-mismatch' });
  });
});

describe('remembered encrypted campaign recovery', () => {
  it('removes an exact stale root after catalog authentication failure and falls back to password', async () => {
    const stale = await publishFixture(false, 1);
    await rememberPublishedFixture(stale.result);

    const current = await publishFixture(false, 101);
    const currentFiles = resultFiles(current.result);
    const prepared = await prepareEncryptedCampaign(SOURCE_URL, {
      fetchFn: fixtureFetch(currentFiles),
    });

    await expect(
      restorePreparedEncryptedCampaign(prepared, { fetchFn: fixtureFetch(currentFiles) })
    ).resolves.toBeNull();
    await expect(
      restoreRememberedCampaignUnlock({
        sourceUrl: SOURCE_URL,
        sourceId: SOURCE_ID,
        revision: REVISION,
      })
    ).resolves.toBeNull();

    const unlocked = await unlockPreparedEncryptedCampaign(prepared, PASSPHRASE, {
      fetchFn: fixtureFetch(currentFiles),
      createWorker: () => new FastWorker(),
    });
    expect(unlocked.catalog.source).toMatchObject({ id: SOURCE_ID, revision: REVISION });
  });

  it('preserves a concurrently written root when stale generation cleanup completes later', async () => {
    const stale = await publishFixture(false, 1);
    await rememberPublishedFixture(stale.result);

    const current = await publishFixture(false, 101);
    const currentFiles = resultFiles(current.result);
    const prepared = await prepareEncryptedCampaign(SOURCE_URL, {
      fetchFn: fixtureFetch(currentFiles),
    });
    let releaseCatalog!: () => void;
    const catalogGate = new Promise<void>((resolve) => {
      releaseCatalog = resolve;
    });
    let catalogRequested!: () => void;
    const catalogRequest = new Promise<void>((resolve) => {
      catalogRequested = resolve;
    });
    const delayedFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const content = currentFiles.get(url);
      if (content === undefined) throw new Error(`missing fixture ${url}`);
      catalogRequested();
      await catalogGate;
      return responseFor(url, content);
    }) as typeof fetch;

    const restoring = restorePreparedEncryptedCampaign(prepared, { fetchFn: delayedFetch });
    await catalogRequest;
    const currentRawRoot = await unwrapCatalogRootKey(
      {
        sourceId: current.result.bootstrap.sourceId,
        passphrase: PASSPHRASE,
        slot: current.result.bootstrap.keySlots[0],
      },
      fastDeriver
    );
    try {
      expect(
        await rememberCampaignUnlock({
          sourceUrl: SOURCE_URL,
          sourceId: SOURCE_ID,
          revision: REVISION,
          rootKey: currentRawRoot,
        })
      ).toBe(true);
    } finally {
      currentRawRoot.fill(0);
    }
    releaseCatalog();

    await expect(restoring).resolves.toBeNull();
    const recovered = await restorePreparedEncryptedCampaign(prepared, {
      fetchFn: fixtureFetch(currentFiles),
    });
    expect(recovered?.catalog.source).toMatchObject({ id: SOURCE_ID, revision: REVISION });
  });

  it('preserves remembered access on catalog transport failure', async () => {
    const fixture = await publishFixture(false);
    const prepared = await rememberPublishedFixture(fixture.result);
    const failedFetch = vi.fn(async () => {
      throw new Error('offline');
    }) as typeof fetch;

    await expectRestoreFailurePreservesRemembered(prepared, failedFetch, {
      code: 'object-fetch-failed',
    });
  });

  it('preserves remembered access on catalog redirect failure', async () => {
    const fixture = await publishFixture(false);
    const prepared = await rememberPublishedFixture(fixture.result);
    const ciphertext = resultFiles(fixture.result).get(fixture.result.bootstrap.catalog.url);
    if (!(ciphertext instanceof Uint8Array)) throw new Error('missing catalog ciphertext');
    const redirectedFetch = vi.fn(async () =>
      responseFor(
        fixture.result.bootstrap.catalog.url,
        ciphertext,
        'https://other.example/catalog.cynenc'
      )
    ) as typeof fetch;

    await expectRestoreFailurePreservesRemembered(prepared, redirectedFetch, {
      code: 'redirect-origin-mismatch',
    });
  });

  it('preserves remembered access on catalog byte-length and hash failures', async () => {
    const fixture = await publishFixture(false);
    const prepared = await rememberPublishedFixture(fixture.result);
    const ciphertext = resultFiles(fixture.result).get(fixture.result.bootstrap.catalog.url);
    if (!(ciphertext instanceof Uint8Array)) throw new Error('missing catalog ciphertext');

    await expectRestoreFailurePreservesRemembered(
      prepared,
      fixtureFetch(
        new Map([
          [fixture.result.bootstrap.catalog.url, ciphertext.subarray(0, ciphertext.byteLength - 1)],
        ])
      ),
      { code: 'byte-length-mismatch' }
    );

    const tampered = new Uint8Array(ciphertext);
    tampered[tampered.byteLength - 1] ^= 1;
    await expectRestoreFailurePreservesRemembered(
      prepared,
      fixtureFetch(new Map([[fixture.result.bootstrap.catalog.url, tampered]])),
      { code: 'object-hash-mismatch' }
    );
  });

  it.each([
    ['invalid UTF-8', Uint8Array.of(0xff, 0xfe, 0xfd)],
    ['invalid JSON', new TextEncoder().encode('{not-json')],
  ])('preserves remembered access on decrypted catalog %s', async (_name, plaintext) => {
    const fixture = await publishFixture(false);
    await rememberPublishedFixture(fixture.result);
    const files = await rewriteCatalogPlaintext(fixture.result, new Uint8Array(plaintext));
    const prepared = await prepareEncryptedCampaign(SOURCE_URL, { fetchFn: fixtureFetch(files) });

    await expectRestoreFailurePreservesRemembered(prepared, fixtureFetch(files), {
      code: 'catalog-mismatch',
    });
  });

  it('preserves remembered access on decrypted descriptor failure', async () => {
    const fixture = await publishFixture(false);
    await rememberPublishedFixture(fixture.result);
    const files = await rewriteFixture(fixture.result, {
      catalogMutator: (catalog) => ({
        ...catalog,
        objects: catalog.objects.map((descriptor, index) =>
          index === 0 ? { ...descriptor, url: 'https://other.example/scenario.cynenc' } : descriptor
        ),
      }),
    });
    const prepared = await prepareEncryptedCampaign(SOURCE_URL, { fetchFn: fixtureFetch(files) });

    await expectRestoreFailurePreservesRemembered(prepared, fixtureFetch(files), {
      code: 'object-url-invalid',
    });
  });

  it('preserves remembered access on decrypted catalog binding failure', async () => {
    const fixture = await publishFixture(false);
    await rememberPublishedFixture(fixture.result);
    const files = await rewriteFixture(fixture.result, {
      catalogMutator: (catalog) => ({
        ...catalog,
        source: { ...catalog.source, revision: 'different-revision' },
      }),
    });
    const prepared = await prepareEncryptedCampaign(SOURCE_URL, { fetchFn: fixtureFetch(files) });

    await expectRestoreFailurePreservesRemembered(prepared, fixtureFetch(files), {
      code: 'catalog-mismatch',
    });
  });
});
