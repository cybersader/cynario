import { verifyAsync, etc as edEtc } from '@noble/ed25519';
import { describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@/types/scenario';
import {
  ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
  EncryptedMarketplaceAuthenticationError,
  canonicalEncryptedMarketplaceBootstrapBytes,
  decodeBase64Url,
  decryptMarketplaceObject,
  sha256BytesHex,
  unwrapCatalogRootKey,
} from './encryptedMarketplace';
import {
  DEFAULT_ARGON2ID_PARAMETERS,
  deriveArgon2idHashWasm,
  normalizeMarketplacePassphrase,
  type Argon2idDeriver,
} from './encryptedMarketplaceArgon2';
import {
  ENCRYPTED_MARKETPLACE_CATALOG_FORMAT,
  parseEncryptedMarketplaceCatalog,
  publishProtectedSource,
  validateEncryptedMarketplaceCatalog,
  type ProtectedPublishResult,
} from './encryptedMarketplacePublish';
import { generateIdentity, signBytes, verifyBytes } from './identity';
import { canonicalSourceLifecycleStatementBytes } from './sourceLifecycle';

const BASE_URL = 'https://campaign.example/acme';
const PASSPHRASE = 'correct horse battery staple';

function scenario(overrides: Partial<Scenario> = {}): Scenario {
  return {
    id: overrides.id ?? 'scenario-private-id',
    version: '2.0',
    startNodeId: 'start',
    meta: {
      title: 'Private Incident Drill',
      description: 'Confidential campaign description.',
      author: 'Security Team',
      created: '2026-01-01T00:00:00Z',
      modified: '2026-01-01T00:00:00Z',
      tags: ['secret-tag', 'campaign'],
    },
    nodes: [
      {
        id: 'start',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Start',
          content: 'Private content.',
          sceneMode: 'video',
          video: { src: 'https://video.example/private' },
          outputs: [],
        },
      },
    ],
    edges: [],
    ...overrides,
  } as Scenario;
}

const fastDeriver: Argon2idDeriver = async ({ passphrase, salt }) => {
  const password = normalizeMarketplacePassphrase(passphrase);
  const input = new Uint8Array(password.byteLength + salt.byteLength);
  input.set(password);
  input.set(salt, password.byteLength);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', input));
};

function deterministicRandom(seed = 0): (length: number) => Uint8Array {
  let cursor = seed;
  return (length) =>
    Uint8Array.from({ length }, () => {
      const value = cursor & 0xff;
      cursor += 1;
      return value;
    });
}

function binaryFile(result: ProtectedPublishResult, objectId: string): Uint8Array {
  const file = result.files.find((candidate) => candidate.path === `objects/${objectId}.cynenc`);
  if (!file || typeof file.content === 'string') throw new Error('Expected encrypted binary file');
  return file.content;
}

async function decryptPublishedCatalog(
  result: ProtectedPublishResult,
  passphrase = PASSPHRASE,
  derive: Argon2idDeriver = fastDeriver
) {
  const rootKey = await unwrapCatalogRootKey(
    {
      sourceId: result.bootstrap.sourceId,
      passphrase,
      slot: result.bootstrap.keySlots[0],
    },
    derive
  );
  const catalogDescriptor = result.bootstrap.catalog;
  const plaintext = await decryptMarketplaceObject({
    ciphertext: binaryFile(result, catalogDescriptor.objectId),
    plaintextSize: catalogDescriptor.plaintextSize,
    rootKey,
    rootSalt: decodeBase64Url(result.bootstrap.rootSalt),
    identity: {
      sourceId: result.bootstrap.sourceId,
      objectId: catalogDescriptor.objectId,
      kind: 'catalog',
    },
    noncePrefix: decodeBase64Url(catalogDescriptor.noncePrefix),
  });
  return { rootKey, catalog: parseEncryptedMarketplaceCatalog(plaintext) };
}

async function decryptFirstPublishedScenario(result: ProtectedPublishResult) {
  const { rootKey, catalog } = await decryptPublishedCatalog(result);
  const descriptor = catalog.objects[0];
  const plaintext = await decryptMarketplaceObject({
    ciphertext: binaryFile(result, descriptor.objectId),
    plaintextSize: descriptor.plaintextSize,
    rootKey,
    rootSalt: decodeBase64Url(result.bootstrap.rootSalt),
    identity: {
      sourceId: descriptor.sourceId,
      objectId: descriptor.objectId,
      kind: descriptor.kind,
    },
    noncePrefix: decodeBase64Url(descriptor.noncePrefix),
  });
  return JSON.parse(new TextDecoder().decode(plaintext));
}

async function publishDeterministic(overrides: Partial<Scenario>[] = []) {
  const scenarios = overrides.length ? overrides.map((item) => scenario(item)) : [scenario()];
  return publishProtectedSource(
    scenarios,
    {
      id: 'acme.campaign',
      revision: '2026-07-r1',
      name: 'Acme Security Campaign',
      trust: 'org',
      note: 'Internal training',
    },
    BASE_URL,
    {
      passphrase: PASSPHRASE,
      deriveArgon2id: fastDeriver,
      randomBytes: deterministicRandom(),
    }
  );
}

describe('protected encrypted marketplace publisher', () => {
  it('rejects an incoherent signing identity before encryption or file assembly', async () => {
    const first = await generateIdentity();
    const second = await generateIdentity();
    const randomBytes = vi.fn(deterministicRandom());

    await expect(
      publishProtectedSource(
        [scenario()],
        {
          id: 'acme.campaign',
          revision: '2026-07-r1',
          name: 'Acme Security Campaign',
          trust: 'org',
        },
        BASE_URL,
        {
          passphrase: PASSPHRASE,
          identity: { ...first, publicKey: second.publicKey },
          deriveArgon2id: fastDeriver,
          randomBytes,
        }
      )
    ).rejects.toThrow(/do not match/);
    expect(randomBytes).not.toHaveBeenCalled();
  });

  it('refuses a future Scenario major before deriving protected keys or ciphertext', async () => {
    await expect(publishDeterministic([{ version: '4.0' }])).rejects.toThrow(
      /newer than supported|version/i
    );
  });

  it('does not publish local file import time, even inside the encrypted catalog', async () => {
    const meta = {
      id: 'acme.campaign',
      name: 'Local drills',
      revision: 'r1',
      localImportedAt: '2001-03-06T15:00:00.000Z',
    };
    const result = await publishProtectedSource([scenario()], meta, BASE_URL, {
      passphrase: PASSPHRASE,
      deriveArgon2id: fastDeriver,
    });
    const { catalog } = await decryptPublishedCatalog(result);
    for (const artifact of [
      result.bootstrap,
      catalog,
      await decryptFirstPublishedScenario(result),
    ]) {
      const text = JSON.stringify(artifact);
      expect(text).not.toContain('localImportedAt');
      expect(text).not.toContain(meta.localImportedAt);
    }
  });

  it('emits a minimal bootstrap and decryptable catalog/scenario objects through the real core', async () => {
    const result = await publishDeterministic();
    expect(result.files.map((file) => file.path)).toEqual([
      'index.json',
      'objects/dHV2d3h5ent8fX5_gIGCgw.cynenc',
      'objects/XF1eX2BhYmNkZWZnaGlqaw.cynenc',
    ]);
    expect(result.files.slice(1).every((file) => file.content instanceof Uint8Array)).toBe(true);
    expect(result.mediaIncluded).toBe(false);
    expect(result.warnings).toEqual([expect.stringMatching(/Media sidecars are not included/)]);

    const { rootKey, catalog } = await decryptPublishedCatalog(result);
    expect(catalog.format).toBe(ENCRYPTED_MARKETPLACE_CATALOG_FORMAT);
    expect(catalog.source).toEqual({
      id: 'acme.campaign',
      revision: '2026-07-r1',
      name: 'Acme Security Campaign',
      trust: 'org',
      note: 'Internal training',
    });
    expect(catalog.entries).toHaveLength(1);
    expect(catalog.objects).toHaveLength(1);
    expect(catalog.entries[0].ref).toEqual({
      sourceId: 'acme.campaign',
      scenarioId: 'scenario-private-id',
    });
    expect(catalog.entries[0].sceneModes).toMatchObject({
      kind: 'single',
      modes: [{ mode: 'video', count: 1 }],
    });

    const descriptor = catalog.objects[0];
    expect(descriptor.sourceId).toBe('acme.campaign');
    expect(descriptor.url).toBe(`${BASE_URL}/objects/${descriptor.objectId}.cynenc`);
    expect(descriptor.chunkSize).toBe(ENCRYPTED_MARKETPLACE_CHUNK_BYTES);
    expect(await sha256BytesHex(binaryFile(result, descriptor.objectId))).toBe(
      descriptor.ciphertextSha256
    );

    const scenarioPlaintext = await decryptMarketplaceObject({
      ciphertext: binaryFile(result, descriptor.objectId),
      plaintextSize: descriptor.plaintextSize,
      rootKey,
      rootSalt: decodeBase64Url(result.bootstrap.rootSalt),
      identity: {
        sourceId: descriptor.sourceId,
        objectId: descriptor.objectId,
        kind: descriptor.kind,
      },
      noncePrefix: decodeBase64Url(descriptor.noncePrefix),
    });
    const decrypted = JSON.parse(new TextDecoder().decode(scenarioPlaintext));
    expect(decrypted.scenario.id).toBe('scenario-private-id');
    expect(decrypted.scenario.meta.title).toBe('Private Incident Drill');
  });

  it('encrypts only canonical Scenario 3 spatial geometry', async () => {
    const legacy = scenario();
    legacy.nodes[0].data.outputs = [
      {
        id: 'console-region',
        type: 'area',
        label: 'Console',
        metadata: {
          source: 'legacy',
          region: {
            x: 10,
            y: 20,
            w: 30,
            h: 25,
            start: 4,
            end: 12,
            shape: 'polygon',
            points: [
              [10, 20],
              [40, 20],
              [40, 45],
              [10, 45],
            ],
          },
        },
      },
    ] as never;
    const result = await publishProtectedSource(
      [legacy],
      {
        id: 'acme.campaign',
        revision: '2026-07-r1',
        name: 'Acme Security Campaign',
        trust: 'org',
      },
      BASE_URL,
      {
        passphrase: PASSPHRASE,
        deriveArgon2id: fastDeriver,
        randomBytes: deterministicRandom(),
      }
    );
    const decrypted = await decryptFirstPublishedScenario(result);
    const output = decrypted.scenario.nodes[0].data.outputs[0];

    expect(decrypted.scenario.version).toBe('3.0');
    expect(output.presentations.video).toMatchObject({
      v: 1,
      geometry: {
        kind: 'polygon',
        points: [
          { x: 0.1, y: 0.2 },
          { x: 0.4, y: 0.2 },
          { x: 0.4, y: 0.45 },
          { x: 0.1, y: 0.45 },
        ],
      },
      start: 4,
      end: 12,
    });
    expect(output.metadata).toEqual({ source: 'legacy' });
  });

  it('has deterministic injected-randomness descriptors and ciphertext hashes', async () => {
    const first = await publishDeterministic();
    const second = await publishDeterministic();
    expect(second.bootstrap).toEqual(first.bootstrap);
    expect(second.catalog).toEqual(first.catalog);
    expect(second.files).toEqual(first.files);
    expect(first.bootstrap.catalog.ciphertextSha256).toBe(
      '20a9688ec0a4562770d4ab404ac63a1c8b7c2cc734c73d29b121168fd10275ad'
    );
  });

  it('does not leak titles, tags, scenario IDs, or media metadata in index.json or filenames', async () => {
    const result = await publishDeterministic([
      {},
      {
        id: 'second-secret-id',
        meta: {
          title: 'Second Hidden Title',
          description: 'Another secret',
          author: 'Hidden Author',
          created: '2026-01-01T00:00:00Z',
          modified: '2026-01-01T00:00:00Z',
          tags: ['ultra-secret-tag'],
        },
      },
    ]);
    const indexFile = result.files[0];
    if (typeof indexFile.content !== 'string') throw new Error('Expected index text');
    const publicSurface = `${indexFile.content}\n${result.files.map((file) => file.path).join('\n')}`;
    for (const secret of [
      'Private Incident Drill',
      'secret-tag',
      'scenario-private-id',
      'Second Hidden Title',
      'ultra-secret-tag',
      'second-secret-id',
      'video.example',
    ]) {
      expect(publicSurface).not.toContain(secret);
    }
    expect(indexFile.content).not.toContain('publicKey');
    expect(
      result.files.slice(1).every((file) => /^objects\/[A-Za-z0-9_-]{22}\.cynenc$/.test(file.path))
    ).toBe(true);
  });

  it('fails closed for a wrong password or tampered catalog ciphertext', async () => {
    const result = await publishDeterministic();
    await expect(decryptPublishedCatalog(result, 'wrong password value')).rejects.toBeInstanceOf(
      EncryptedMarketplaceAuthenticationError
    );

    const descriptor = result.bootstrap.catalog;
    const tampered = new Uint8Array(binaryFile(result, descriptor.objectId));
    tampered[tampered.length - 1] ^= 1;
    expect(await sha256BytesHex(tampered)).not.toBe(descriptor.ciphertextSha256);
    const rootKey = await unwrapCatalogRootKey(
      {
        sourceId: result.bootstrap.sourceId,
        passphrase: PASSPHRASE,
        slot: result.bootstrap.keySlots[0],
      },
      fastDeriver
    );
    await expect(
      decryptMarketplaceObject({
        ciphertext: tampered,
        plaintextSize: descriptor.plaintextSize,
        rootKey,
        rootSalt: decodeBase64Url(result.bootstrap.rootSalt),
        identity: {
          sourceId: result.bootstrap.sourceId,
          objectId: descriptor.objectId,
          kind: 'catalog',
        },
        noncePrefix: decodeBase64Url(descriptor.noncePrefix),
      })
    ).rejects.toBeInstanceOf(EncryptedMarketplaceAuthenticationError);
  });

  it('signs only the finalized canonical bootstrap bytes and embeds no trust-anchor key', async () => {
    const identity = await generateIdentity();
    const result = await publishProtectedSource(
      [scenario()],
      {
        id: 'signed.source',
        revision: 'signed-r1',
        name: 'Signed source',
        trust: 'org',
      },
      BASE_URL,
      {
        passphrase: PASSPHRASE,
        identity,
        keyId: 'publisher-current',
        deriveArgon2id: fastDeriver,
        randomBytes: deterministicRandom(7),
      }
    );
    expect(result.bootstrap.signature?.keyId).toBe('publisher-current');
    expect(result.bootstrap.signature?.value).toBe(
      await signBytes(
        canonicalEncryptedMarketplaceBootstrapBytes(result.bootstrap),
        identity.privateKey
      )
    );
    expect(result.bootstrap).not.toHaveProperty('publicKey');
    const verified = await verifyAsync(
      edEtc.hexToBytes(result.bootstrap.signature?.value ?? ''),
      canonicalEncryptedMarketplaceBootstrapBytes(result.bootstrap),
      edEtc.hexToBytes(identity.publicKey)
    );
    expect(verified).toBe(true);

    const changed = {
      ...result.bootstrap,
      catalog: { ...result.bootstrap.catalog, ciphertextSha256: '00'.repeat(32) },
    };
    expect(
      await verifyAsync(
        edEtc.hexToBytes(result.bootstrap.signature?.value ?? ''),
        canonicalEncryptedMarketplaceBootstrapBytes(changed),
        edEtc.hexToBytes(identity.publicKey)
      )
    ).toBe(false);
  });

  it('emits the same signed public lifecycle statement as lifecycle.json without changing bootstrap', async () => {
    const identity = await generateIdentity();
    const result = await publishProtectedSource(
      [scenario()],
      {
        id: 'signed.source',
        revision: 'signed-r2',
        name: 'Signed source',
        trust: 'org',
        lifecycle: {
          sequence: 8,
          state: 'replaced',
          successorUrl: 'https://campaign.example/replacement/index.json?tenant=alpha',
          reason: 'Use the replacement source.',
          stampedAt: '2026-08-02T14:30:00Z',
        },
      },
      BASE_URL,
      {
        passphrase: PASSPHRASE,
        identity,
        keyId: 'publisher-current',
        deriveArgon2id: fastDeriver,
        randomBytes: deterministicRandom(9),
      }
    );

    expect(result.files.map((file) => file.path).at(-2)).toBe('lifecycle.json');
    expect(result.files.map((file) => file.path).at(-1)).toBe('index.json');
    expect(result.bootstrap).not.toHaveProperty('lifecycle');
    expect(result.catalog.source).not.toHaveProperty('lifecycle');
    expect(result.lifecycle).toMatchObject({
      format: 'source-lifecycle/1',
      sourceId: result.bootstrap.sourceId,
      revision: result.bootstrap.revision,
      sequence: 8,
      signature: { algorithm: 'Ed25519', keyId: 'publisher-current' },
    });
    const sidecar = result.files.find((file) => file.path === 'lifecycle.json');
    if (!sidecar || typeof sidecar.content !== 'string' || !result.lifecycle) {
      throw new Error('Expected lifecycle sidecar');
    }
    expect(JSON.parse(sidecar.content)).toEqual(result.lifecycle);
    expect(
      await verifyBytes(
        canonicalSourceLifecycleStatementBytes(result.lifecycle),
        result.lifecycle.signature.value,
        identity.publicKey
      )
    ).toBe(true);

    const publicSurface = sidecar.content;
    for (const secret of [
      PASSPHRASE,
      'Private Incident Drill',
      'secret-tag',
      'scenario-private-id',
      result.bootstrap.rootSalt,
      result.bootstrap.catalog.objectId,
    ]) {
      expect(publicSurface).not.toContain(secret);
    }
  });

  it('rejects protected lifecycle without identity before encrypting output', async () => {
    await expect(
      publishProtectedSource(
        [scenario()],
        {
          id: 'unsigned.source',
          revision: 'r1',
          name: 'Unsigned source',
          lifecycle: { sequence: 1, state: 'withdrawn' },
        },
        BASE_URL,
        {
          passphrase: PASSPHRASE,
          deriveArgon2id: fastDeriver,
          randomBytes: deterministicRandom(),
        }
      )
    ).rejects.toThrow(/signing identity/);
  });

  it('uses real Argon2id to publish and decrypt a protected catalog', async () => {
    const result = await publishProtectedSource(
      [scenario({ id: 'real-argon2' })],
      {
        id: 'real.argon2.source',
        revision: 'r1',
        name: 'Real Argon2 source',
        trust: 'community',
      },
      BASE_URL,
      {
        passphrase: PASSPHRASE,
        parameters: DEFAULT_ARGON2ID_PARAMETERS,
        deriveArgon2id: deriveArgon2idHashWasm,
        randomBytes: deterministicRandom(19),
      }
    );
    const { catalog } = await decryptPublishedCatalog(result, PASSPHRASE, deriveArgon2idHashWasm);
    expect(catalog.entries[0].ref.scenarioId).toBe('real-argon2');
  }, 30_000);

  it('refuses short passphrases, duplicate/unsafe IDs, and malformed source options', async () => {
    await expect(
      publishProtectedSource(
        [scenario()],
        { id: 'source', revision: 'r1', name: 'Source' },
        BASE_URL,
        { passphrase: 'too short', deriveArgon2id: fastDeriver }
      )
    ).rejects.toThrow(/offline-guessing/);

    await expect(
      publishProtectedSource(
        [scenario(), scenario()],
        { id: 'source', revision: 'r1', name: 'Source' },
        BASE_URL,
        { passphrase: PASSPHRASE, deriveArgon2id: fastDeriver }
      )
    ).rejects.toThrow(/Duplicate scenario id/);

    await expect(
      publishProtectedSource(
        [scenario({ id: '../unsafe' })],
        { id: 'source', revision: 'r1', name: 'Source' },
        BASE_URL,
        { passphrase: PASSPHRASE, deriveArgon2id: fastDeriver }
      )
    ).rejects.toThrow(/safe single identifier/);

    await expect(
      publishProtectedSource(
        [scenario()],
        { id: '../unsafe-source', revision: 'r1', name: 'Source' },
        BASE_URL,
        { passphrase: PASSPHRASE, deriveArgon2id: fastDeriver }
      )
    ).rejects.toThrow(/safe single identifier/);

    await expect(
      publishProtectedSource(
        [scenario()],
        { id: 'source', revision: 'r1', name: 'Source', trust: 'official' },
        BASE_URL,
        { passphrase: PASSPHRASE, deriveArgon2id: fastDeriver }
      )
    ).rejects.toThrow(/community or org/);
  });
});

describe('encrypted marketplace catalog schema', () => {
  it('rejects unsupported fields, source mismatches, unreferenced objects, and injected summaries', async () => {
    const result = await publishDeterministic();
    const catalog = result.catalog;

    expect(() => validateEncryptedMarketplaceCatalog({ ...catalog, unexpected: true })).toThrow(
      /unsupported field/
    );
    expect(() =>
      validateEncryptedMarketplaceCatalog({
        ...catalog,
        objects: [{ ...catalog.objects[0], sourceId: 'other.source' }],
      })
    ).toThrow(/does not match/);
    expect(() =>
      validateEncryptedMarketplaceCatalog({
        ...catalog,
        objects: [...catalog.objects, { ...catalog.objects[0], objectId: 'unreferenced-object' }],
      })
    ).toThrow(/unreferenced/);
    expect(() =>
      validateEncryptedMarketplaceCatalog({
        ...catalog,
        entries: [
          {
            ...catalog.entries[0],
            sceneModes: { ...catalog.entries[0].sceneModes, text: '<script>bad</script>' },
          },
        ],
      })
    ).toThrow(/summary is invalid/);
  });
});
