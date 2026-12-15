import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';
import { IDBFactory } from 'fake-indexeddb';
import { createSampleScenario } from './sampleScenario';
import {
  decodeBase64Url,
  encodeBase64Url,
  encryptMarketplaceObject,
  sha256BytesHex,
  unwrapCatalogRootKey,
} from './encryptedMarketplace';
import { hashBlob } from './assets/assetRef';
import { getAsset } from './assets/assetStore';
import { resolveCoverImage } from './assets/cover';
import {
  normalizeMarketplacePassphrase,
  type Argon2idDeriver,
  type MarketplaceCryptoWorkerLike,
  type MarketplaceCryptoWorkerRequest,
} from './encryptedMarketplaceArgon2';
import {
  encryptedCampaignScenarioCover,
  inspectEncryptedCampaignScenario,
  openEncryptedCampaign,
} from './encryptedMarketplaceConsumer';
import {
  protectedMediaMatchesMime,
  transferEncryptedCampaignScenarioMedia,
  verifyEncryptedCampaignMediaAvailability,
} from './encryptedMarketplaceMedia';
import {
  ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT,
  mediaChunkPath,
} from './encryptedMarketplaceCatalogV2';
import { ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT } from './encryptedMarketplaceCatalogV3';
import { publishProtectedSourceWithMedia } from './encryptedMarketplacePublish';
import type { ProtectedPackageSink } from './protectedPackage';
import type { Scenario } from '@/types/scenario';

const originalBlob = globalThis.Blob;
const BASE_URL = 'https://protected.example/source/';
const SOURCE_URL = `${BASE_URL}index.json`;
const PASSPHRASE = 'correct horse battery staple';

const fastDeriver: Argon2idDeriver = async ({ passphrase, salt }) => {
  const password = normalizeMarketplacePassphrase(passphrase);
  const input = new Uint8Array(password.byteLength + salt.byteLength);
  input.set(password);
  input.set(salt, password.byteLength);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', input));
};

class FastWorker implements MarketplaceCryptoWorkerLike {
  private listeners = new Set<(event: { data: unknown }) => void>();

  postMessage(message: MarketplaceCryptoWorkerRequest): void {
    void fastDeriver({
      passphrase: message.passphrase,
      salt: new Uint8Array(message.salt),
      parameters: message.parameters,
    }).then((key) => {
      for (const listener of this.listeners) {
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

  addEventListener(type: 'message' | 'error' | 'messageerror', listener: never): void {
    if (type === 'message') this.listeners.add(listener as (event: { data: unknown }) => void);
  }

  removeEventListener(type: 'message' | 'error' | 'messageerror', listener: never): void {
    if (type === 'message') this.listeners.delete(listener as (event: { data: unknown }) => void);
  }

  terminate(): void {}
}

function deterministicRandom(seed = 0): (length: number) => Uint8Array {
  let cursor = seed;
  return (length) => Uint8Array.from({ length }, () => cursor++ & 0xff);
}

function packageSink() {
  const files = new Map<string, Uint8Array>();
  const sink: ProtectedPackageSink = {
    async writeFile(path, bytes) {
      files.set(path, new Uint8Array(bytes));
    },
    async close() {},
    async abort() {
      files.clear();
    },
  };
  return { files, sink };
}

function mp4Blob(payloadBytes = 128, type = 'video/mp4'): Blob {
  const bytes = new Uint8Array(24 + payloadBytes);
  bytes.set([0, 0, 0, 24], 0);
  bytes.set(new TextEncoder().encode('ftypisom'), 4);
  bytes.set(new TextEncoder().encode('isommp42'), 16);
  for (let index = 24; index < bytes.length; index += 1) bytes[index] = index & 0xff;
  return new Blob([bytes.buffer], { type });
}

function pngBlob(payloadBytes = 128): Blob {
  const bytes = new Uint8Array(8 + payloadBytes);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (let index = 8; index < bytes.length; index += 1) bytes[index] = index & 0xff;
  return new Blob([bytes.buffer], { type: 'image/png' });
}

function scenarioWithAssets(src: string, poster?: string): Scenario {
  const scenario = structuredClone(createSampleScenario());
  scenario.id = 'protected-media-scenario';
  scenario.meta = {
    ...scenario.meta,
    title: 'Protected media scenario',
  };
  scenario.nodes[0].data.sceneMode = 'video';
  scenario.nodes[0].data.video = { src, ...(poster ? { poster } : {}) };
  return scenario;
}

async function publishFixture(blobs: Blob[]) {
  const refs = await Promise.all(
    blobs.map(async (blob) => `asset:sha256-${await hashBlob(blob)}` as const)
  );
  const output = packageSink();
  const result = await publishProtectedSourceWithMedia(
    [scenarioWithAssets(refs[0], refs[1])],
    {
      id: 'protected.media.source',
      revision: 'r2',
      name: 'Protected media source',
      trust: 'org',
    },
    {
      passphrase: PASSPHRASE,
      deriveArgon2id: fastDeriver,
      randomBytes: deterministicRandom(),
      resolveAsset: async (hash) => blobs[refs.findIndex((ref) => ref.endsWith(hash))] ?? null,
      sink: output.sink,
    }
  );
  output.files.set(
    'index.json',
    new TextEncoder().encode(JSON.stringify(result.bootstrap, null, 2))
  );
  return { ...output, result, refs };
}

async function downgradeFixtureToV2(
  fixture: Awaited<ReturnType<typeof publishFixture>>
): Promise<void> {
  const rootKey = await unwrapCatalogRootKey(
    {
      sourceId: fixture.result.bootstrap.sourceId,
      passphrase: PASSPHRASE,
      slot: fixture.result.bootstrap.keySlots[0],
    },
    fastDeriver
  );
  try {
    const entries = fixture.result.catalog.entries.map((entry) => {
      const { cover: _cover, ...v2Entry } = entry;
      return v2Entry;
    });
    const catalog = {
      ...fixture.result.catalog,
      format: ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT,
      entries,
    };
    const descriptor = fixture.result.bootstrap.catalog;
    const noncePrefix = new Uint8Array(8).fill(0xe2);
    const encrypted = await encryptMarketplaceObject({
      plaintext: new TextEncoder().encode(JSON.stringify(catalog)),
      rootKey,
      rootSalt: decodeBase64Url(fixture.result.bootstrap.rootSalt),
      identity: {
        sourceId: fixture.result.bootstrap.sourceId,
        objectId: descriptor.objectId,
        kind: 'catalog',
      },
      noncePrefix,
    });
    const bootstrap = {
      ...fixture.result.bootstrap,
      catalog: {
        ...descriptor,
        plaintextSize: encrypted.plaintextSize,
        ciphertextSize: encrypted.ciphertext.byteLength,
        ciphertextSha256: await sha256BytesHex(encrypted.ciphertext),
        chunkCount: encrypted.chunkCount,
        noncePrefix: encodeBase64Url(noncePrefix),
      },
    };
    fixture.files.set(descriptor.url, encrypted.ciphertext);
    fixture.files.set('index.json', new TextEncoder().encode(JSON.stringify(bootstrap, null, 2)));
  } finally {
    rootKey.fill(0);
  }
}

function fixtureFetch(files: Map<string, Uint8Array>) {
  return vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url).pathname.slice(new URL(BASE_URL).pathname.length);
    const bytes = files.get(path);
    const response = new Response(bytes ? new Uint8Array(bytes).buffer : 'missing', {
      status: bytes ? 200 : 404,
      headers: bytes ? { 'content-length': String(bytes.byteLength) } : undefined,
    });
    Object.defineProperty(response, 'url', { value: url });
    return response;
  });
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('Blob', NodeBlob);
});

afterAll(() => {
  vi.stubGlobal('Blob', originalBlob);
});

describe('protected marketplace media transfer', () => {
  it('fetches no media before selection, then verifies and commits through the asset store', async () => {
    const fixture = await publishFixture([mp4Blob(1024 * 1024 + 19)]);
    const fetchFn = fixtureFetch(fixture.files);
    const session = await openEncryptedCampaign(SOURCE_URL, PASSPHRASE, {
      fetchFn: fetchFn as typeof fetch,
      createWorker: () => new FastWorker(),
    });
    const mediaPaths =
      session.catalog.format === ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT ||
      session.catalog.format === ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT
        ? session.catalog.assets.flatMap((asset) =>
            Array.from({ length: asset.chunkCount }, (_, index) =>
              mediaChunkPath(asset.objectId, index)
            )
          )
        : [];
    expect(
      fetchFn.mock.calls.some(([input]) => mediaPaths.some((path) => String(input).endsWith(path)))
    ).toBe(false);

    const inspection = await inspectEncryptedCampaignScenario(session, 'protected-media-scenario', {
      fetchFn: fetchFn as typeof fetch,
    });
    expect(inspection.ok).toBe(true);
    expect(
      fetchFn.mock.calls.some(([input]) => mediaPaths.some((path) => String(input).endsWith(path)))
    ).toBe(false);

    const progress = vi.fn();
    const transferred = await transferEncryptedCampaignScenarioMedia(
      session,
      'protected-media-scenario',
      { fetchFn: fetchFn as typeof fetch, onProgress: progress }
    );
    expect(transferred).toMatchObject({
      requiredAssets: 1,
      transferredAssets: 1,
      reusedAssets: 0,
    });
    expect(progress).toHaveBeenCalled();
    expect(await getAsset(fixture.refs[0].slice('asset:sha256-'.length))).not.toBeNull();

    const mediaRequest = fetchFn.mock.calls.find(([input]) =>
      mediaPaths.some((path) => String(input).endsWith(path))
    );
    expect(mediaRequest?.[1]).toMatchObject({
      credentials: 'omit',
      redirect: 'manual',
      cache: 'no-store',
    });
  });

  it('continues to unlock and transfer exact catalog v2 packages', async () => {
    const fixture = await publishFixture([mp4Blob(96)]);
    await downgradeFixtureToV2(fixture);
    const fetchFn = fixtureFetch(fixture.files);
    const session = await openEncryptedCampaign(SOURCE_URL, PASSPHRASE, {
      fetchFn: fetchFn as typeof fetch,
      createWorker: () => new FastWorker(),
    });

    expect(session.catalog.format).toBe(ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT);
    expect(encryptedCampaignScenarioCover(session, 'protected-media-scenario')).toBeNull();
    await expect(
      transferEncryptedCampaignScenarioMedia(session, 'protected-media-scenario', {
        fetchFn: fetchFn as typeof fetch,
      })
    ).resolves.toMatchObject({ requiredAssets: 1, transferredAssets: 1 });
  });

  it('keeps cover bytes encrypted until unlock and commits them before local rendering', async () => {
    const coverBlob = pngBlob();
    const hash = await hashBlob(coverBlob);
    const ref = `asset:sha256-${hash}` as const;
    const covered = structuredClone(createSampleScenario());
    covered.id = 'protected-cover-scenario';
    covered.meta = {
      ...covered.meta,
      title: 'Protected cover scenario',
      cover: { image: ref, focalPoint: { x: 0.15, y: 0.85 } },
    };
    const output = packageSink();
    const result = await publishProtectedSourceWithMedia(
      [covered],
      {
        id: 'protected.cover.source',
        revision: 'r3',
        name: 'Protected cover source',
        trust: 'org',
      },
      {
        passphrase: PASSPHRASE,
        deriveArgon2id: fastDeriver,
        randomBytes: deterministicRandom(9),
        resolveAsset: async (requestedHash) => (requestedHash === hash ? coverBlob : null),
        sink: output.sink,
      }
    );
    output.files.set(
      'index.json',
      new TextEncoder().encode(JSON.stringify(result.bootstrap, null, 2))
    );
    const fetchFn = fixtureFetch(output.files);

    expect(await getAsset(hash)).toBeNull();
    expect(await resolveCoverImage(ref)).toBeNull();
    const session = await openEncryptedCampaign(SOURCE_URL, PASSPHRASE, {
      fetchFn: fetchFn as typeof fetch,
      createWorker: () => new FastWorker(),
    });
    expect(session.catalog.format).toBe(ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT);
    expect(encryptedCampaignScenarioCover(session, covered.id)).toEqual({
      image: ref,
      focalPoint: { x: 0.15, y: 0.85 },
    });
    expect(await getAsset(hash)).toBeNull();

    const inspection = await inspectEncryptedCampaignScenario(session, covered.id, {
      fetchFn: fetchFn as typeof fetch,
    });
    expect(inspection.ok).toBe(true);
    expect(await getAsset(hash)).toBeNull();
    expect(await resolveCoverImage(ref)).toBeNull();

    await transferEncryptedCampaignScenarioMedia(session, covered.id, {
      fetchFn: fetchFn as typeof fetch,
    });
    expect(await getAsset(hash)).not.toBeNull();
    const rendered = await resolveCoverImage(ref);
    expect(rendered).toMatchObject({ type: 'image/png' });
    rendered?.revoke();
  });

  it('authenticates bounded first and final media chunks for hosted verification', async () => {
    const fixture = await publishFixture([mp4Blob(1024 * 1024 + 19)]);
    const fetchFn = fixtureFetch(fixture.files);
    const session = await openEncryptedCampaign(SOURCE_URL, PASSPHRASE, {
      fetchFn: fetchFn as typeof fetch,
      createWorker: () => new FastWorker(),
    });

    await expect(
      verifyEncryptedCampaignMediaAvailability(session, { fetchFn: fetchFn as typeof fetch })
    ).resolves.toMatchObject({ assets: 1, authenticatedChunks: 2 });
    expect(await getAsset(fixture.refs[0].slice('asset:sha256-'.length))).toBeNull();

    const asset = fixture.result.catalog.assets[0];
    const finalPath = mediaChunkPath(asset.objectId, asset.chunkCount - 1);
    const tampered = new Uint8Array(fixture.files.get(finalPath)!);
    tampered[0] ^= 0xff;
    fixture.files.set(finalPath, tampered);
    await expect(
      verifyEncryptedCampaignMediaAvailability(session, { fetchFn: fetchFn as typeof fetch })
    ).rejects.toBeTruthy();
  });

  it('rejects MIME-confused bytes and commits no asset', async () => {
    const fixture = await publishFixture([
      new Blob([new TextEncoder().encode('<html>active</html>')], { type: 'video/mp4' }),
    ]);
    const fetchFn = fixtureFetch(fixture.files);
    const session = await openEncryptedCampaign(SOURCE_URL, PASSPHRASE, {
      fetchFn: fetchFn as typeof fetch,
      createWorker: () => new FastWorker(),
    });
    await expect(
      transferEncryptedCampaignScenarioMedia(session, 'protected-media-scenario', {
        fetchFn: fetchFn as typeof fetch,
      })
    ).rejects.toMatchObject({ code: 'media-type-mismatch' });
    expect(await getAsset(fixture.refs[0].slice('asset:sha256-'.length))).toBeNull();
  });

  it('rolls back earlier new assets when a later encrypted chunk is tampered', async () => {
    const fixture = await publishFixture([mp4Blob(80), mp4Blob(96)]);
    const second = fixture.result.catalog.assets[1];
    const secondPath = mediaChunkPath(second.objectId, 0);
    const tampered = new Uint8Array(fixture.files.get(secondPath)!);
    tampered[0] ^= 0xff;
    fixture.files.set(secondPath, tampered);
    const fetchFn = fixtureFetch(fixture.files);
    const session = await openEncryptedCampaign(SOURCE_URL, PASSPHRASE, {
      fetchFn: fetchFn as typeof fetch,
      createWorker: () => new FastWorker(),
    });
    await expect(
      transferEncryptedCampaignScenarioMedia(session, 'protected-media-scenario', {
        fetchFn: fetchFn as typeof fetch,
      })
    ).rejects.toBeTruthy();
    for (const ref of fixture.refs) {
      expect(await getAsset(ref.slice('asset:sha256-'.length))).toBeNull();
    }
  });

  it('sniffs supported passive formats instead of trusting MIME metadata alone', async () => {
    expect(await protectedMediaMatchesMime(mp4Blob(), 'video/mp4')).toBe(true);
    expect(
      await protectedMediaMatchesMime(
        new Blob([new TextEncoder().encode('<svg/>')], { type: 'image/png' }),
        'image/png'
      )
    ).toBe(false);
  });
});
