import { Blob as NodeBlob } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@/types/scenario';
import {
  canonicalEncryptedMarketplaceBootstrapBytes,
  decodeBase64Url,
  decryptMarketplaceObject,
  unwrapCatalogRootKey,
} from './encryptedMarketplace';
import { normalizeMarketplacePassphrase, type Argon2idDeriver } from './encryptedMarketplaceArgon2';
import { mediaChunkPath } from './encryptedMarketplaceCatalogV2';
import {
  ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT,
  parseEncryptedMarketplaceCatalogV3,
} from './encryptedMarketplaceCatalogV3';
import {
  publishProtectedSourceWithMedia,
  type ProtectedMediaPublishResult,
} from './encryptedMarketplacePublish';
import { createMarketplaceChunkDecryptor } from './encryptedMarketplaceStream';
import { hashBlob } from './assets/assetRef';
import type { ProtectedPackageSink } from './protectedPackage';
import { generateIdentity, signBytes, verifyBytes } from './identity';
import { canonicalSourceLifecycleStatementBytes } from './sourceLifecycle';

const PASSPHRASE = 'correct horse battery staple';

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

function mediaBlob(bytes: Uint8Array, type = 'video/mp4'): Blob {
  return new NodeBlob([new Uint8Array(bytes).buffer], { type }) as unknown as Blob;
}

function pngBlob(payload = 'protected cover'): Blob {
  const signature = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return mediaBlob(
    new Uint8Array([...signature, ...new TextEncoder().encode(payload)]),
    'image/png'
  );
}

function concatenate(chunks: Uint8Array[]): Uint8Array {
  const size = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function packageSink() {
  const files = new Map<string, Uint8Array>();
  const order: string[] = [];
  const abort = vi.fn(async () => {
    files.clear();
    order.length = 0;
  });
  const close = vi.fn(async () => undefined);
  const sink: ProtectedPackageSink = {
    async writeFile(path, bytes) {
      files.set(path, new Uint8Array(bytes));
      order.push(path);
    },
    close,
    abort,
  };
  return { files, order, close, abort, sink };
}

function scenario(id: string, assetRef: string): Scenario {
  return {
    id,
    version: '2.0',
    startNodeId: `${id}-start`,
    meta: {
      title: `Private ${id}`,
      description: 'Confidential protected-media scenario.',
      author: 'Security Team',
      created: '2026-01-01T00:00:00Z',
      modified: '2026-01-01T00:00:00Z',
      tags: ['private'],
    },
    nodes: [
      {
        id: `${id}-start`,
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Video Scene',
          content: '[Video](video:stage)',
          sceneMode: 'video',
          video: { src: assetRef, poster: assetRef },
          outputs: [],
        },
      },
    ],
    edges: [],
  } as Scenario;
}

async function decryptCatalog(result: ProtectedMediaPublishResult, files: Map<string, Uint8Array>) {
  const rootKey = await unwrapCatalogRootKey(
    {
      sourceId: result.bootstrap.sourceId,
      passphrase: PASSPHRASE,
      slot: result.bootstrap.keySlots[0],
    },
    fastDeriver
  );
  const descriptor = result.bootstrap.catalog;
  const ciphertext = files.get(descriptor.url);
  if (!ciphertext) throw new Error('Missing encrypted catalog');
  const plaintext = await decryptMarketplaceObject({
    ciphertext,
    plaintextSize: descriptor.plaintextSize,
    rootKey,
    rootSalt: decodeBase64Url(result.bootstrap.rootSalt),
    identity: {
      sourceId: result.bootstrap.sourceId,
      objectId: descriptor.objectId,
      kind: 'catalog',
    },
    noncePrefix: decodeBase64Url(descriptor.noncePrefix),
  });
  return { rootKey, catalog: parseEncryptedMarketplaceCatalogV3(plaintext) };
}

describe('protected media publisher', () => {
  it('rejects an incoherent publisher identity before resolving assets or writing the sink', async () => {
    const first = await generateIdentity();
    const second = await generateIdentity();
    const output = packageSink();
    const resolveAsset = vi.fn(async () => null);

    await expect(
      publishProtectedSourceWithMedia(
        [scenario('scenario-one', `asset:sha256-${'ab'.repeat(32)}`)],
        {
          id: 'protected.source',
          revision: 'r2',
          name: 'Protected source',
          trust: 'org',
        },
        {
          passphrase: PASSPHRASE,
          identity: { ...first, publicKey: second.publicKey },
          deriveArgon2id: fastDeriver,
          randomBytes: deterministicRandom(),
          resolveAsset,
          sink: output.sink,
        }
      )
    ).rejects.toThrow(/do not match/);

    expect(resolveAsset).not.toHaveBeenCalled();
    expect(output.order).toEqual([]);
    expect(output.close).not.toHaveBeenCalled();
    expect(output.abort).not.toHaveBeenCalled();
  });

  it('publishes deduplicated opaque media chunks and writes index.json last', async () => {
    const mediaBytes = Uint8Array.from({ length: 1024 * 1024 + 7 }, (_, i) => i & 0xff);
    const blob = mediaBlob(mediaBytes);
    const hash = await hashBlob(blob);
    const ref = `asset:sha256-${hash}` as const;
    const output = packageSink();
    const result = await publishProtectedSourceWithMedia(
      [scenario('scenario-one', ref), scenario('scenario-two', ref)],
      {
        id: 'protected.source',
        revision: 'r2',
        name: 'Protected source',
        trust: 'org',
      },
      {
        passphrase: PASSPHRASE,
        deriveArgon2id: fastDeriver,
        randomBytes: deterministicRandom(),
        resolveAsset: async (requestedHash) => (requestedHash === hash ? blob : null),
        sink: output.sink,
      }
    );

    expect(result.mediaIncluded).toBe(true);
    expect(result.mediaBytes).toBe(blob.size);
    expect(output.close).toHaveBeenCalledOnce();
    expect(output.abort).not.toHaveBeenCalled();
    expect(output.order.at(-1)).toBe('index.json');
    expect(output.order).not.toContain('lifecycle.json');
    expect(new TextDecoder().decode(output.files.get('index.json'))).toBe(
      JSON.stringify(result.bootstrap, null, 2)
    );

    const { rootKey, catalog } = await decryptCatalog(result, output.files);
    expect(catalog.entries).toHaveLength(2);
    expect(catalog.assets).toHaveLength(1);
    expect(catalog.entries.every((entry) => entry.requiredAssets.join() === ref)).toBe(true);
    expect(catalog.entries.every((entry) => entry.mediaBytes === blob.size)).toBe(true);
    const asset = catalog.assets[0];
    expect(asset.assetRef).toBe(ref);
    expect(asset.chunkCount).toBe(2);
    expect(output.files.has(mediaChunkPath(asset.objectId, 0))).toBe(true);
    expect(output.files.has(mediaChunkPath(asset.objectId, 1))).toBe(true);

    const decryptor = await createMarketplaceChunkDecryptor({
      rootKey,
      rootSalt: decodeBase64Url(result.bootstrap.rootSalt),
      identity: {
        sourceId: result.bootstrap.sourceId,
        objectId: asset.objectId,
        kind: 'asset',
      },
      noncePrefix: decodeBase64Url(asset.noncePrefix),
      plaintextSize: asset.plaintextSize,
    });
    const decrypted: Uint8Array[] = [];
    for (let index = 0; index < asset.chunkCount; index += 1) {
      const ciphertext = output.files.get(mediaChunkPath(asset.objectId, index));
      if (!ciphertext) throw new Error('Missing encrypted media chunk');
      decrypted.push(await decryptor.decrypt(index, ciphertext));
    }
    const decryptedBytes = concatenate(decrypted);
    expect(decryptedBytes.byteLength).toBe(blob.size);
    expect(await hashBlob(mediaBlob(decryptedBytes, asset.mimeType))).toBe(hash);

    const publicSurface = `${new TextDecoder().decode(output.files.get('index.json'))}\n${[
      ...output.files.keys(),
    ].join('\n')}`;
    expect(publicSurface).not.toContain(PASSPHRASE);
    expect(publicSurface).not.toContain(hash);
    expect(publicSurface).not.toContain('Private scenario-one');
    expect(publicSurface).not.toContain('video/mp4');
    expect(result.bootstrap.catalog.url).toMatch(/^objects\/[A-Za-z0-9_-]+\.cynenc$/);
  });

  it('writes a signed public lifecycle sidecar immediately before the final index commit', async () => {
    const blob = mediaBlob(new Uint8Array([1, 2, 3, 4]));
    const hash = await hashBlob(blob);
    const ref = `asset:sha256-${hash}` as const;
    const output = packageSink();
    const identity = await generateIdentity();
    const result = await publishProtectedSourceWithMedia(
      [scenario('lifecycle-scenario', ref)],
      {
        id: 'protected.source',
        revision: 'r4',
        name: 'Protected source',
        trust: 'org',
        lifecycle: { sequence: 4, state: 'withdrawn', reason: 'No longer maintained.' },
      },
      {
        passphrase: PASSPHRASE,
        identity,
        keyId: 'publisher-current',
        deriveArgon2id: fastDeriver,
        randomBytes: deterministicRandom(11),
        resolveAsset: async () => blob,
        sink: output.sink,
      }
    );

    expect(output.order.slice(-2)).toEqual(['lifecycle.json', 'index.json']);
    expect(result.bootstrap.signature?.value).toBe(
      await signBytes(
        canonicalEncryptedMarketplaceBootstrapBytes(result.bootstrap),
        identity.privateKey
      )
    );
    expect(result.lifecycle).toBeDefined();
    if (!result.lifecycle) throw new Error('Expected lifecycle statement');
    expect(
      await verifyBytes(
        canonicalSourceLifecycleStatementBytes(result.lifecycle),
        result.lifecycle.signature.value,
        identity.publicKey
      )
    ).toBe(true);
    const sidecar = new TextDecoder().decode(output.files.get('lifecycle.json'));
    expect(JSON.parse(sidecar)).toEqual(result.lifecycle);
    expect(sidecar).not.toContain('Private lifecycle-scenario');
    expect(sidecar).not.toContain(hash);
    expect(sidecar).not.toContain(PASSPHRASE);
  });

  it('aborts and clears a staged lifecycle sidecar when the final index write fails', async () => {
    const blob = mediaBlob(new Uint8Array([5, 6, 7, 8]));
    const hash = await hashBlob(blob);
    const ref = `asset:sha256-${hash}` as const;
    const output = packageSink();
    const identity = await generateIdentity();
    const writeFile = output.sink.writeFile.bind(output.sink);
    output.sink.writeFile = async (path, bytes) => {
      if (path === 'index.json') throw new Error('index write failed');
      await writeFile(path, bytes);
    };

    await expect(
      publishProtectedSourceWithMedia(
        [scenario('abort-lifecycle', ref)],
        {
          id: 'protected.source',
          revision: 'r5',
          name: 'Protected source',
          lifecycle: { sequence: 5, state: 'deprecated' },
        },
        {
          passphrase: PASSPHRASE,
          identity,
          deriveArgon2id: fastDeriver,
          randomBytes: deterministicRandom(13),
          resolveAsset: async () => blob,
          sink: output.sink,
        }
      )
    ).rejects.toThrow(/index write failed/);
    expect(output.abort).toHaveBeenCalledOnce();
    expect(output.files.size).toBe(0);
    expect(output.order).toEqual([]);
  });

  it('publishes Scenario-owned cover metadata only inside strict catalog v3', async () => {
    const blob = pngBlob();
    const hash = await hashBlob(blob);
    const ref = `asset:sha256-${hash}` as const;
    const covered = scenario('covered-scenario', ref);
    covered.meta.cover = { image: ref, focalPoint: { x: 0.2, y: 0.8 } };
    const output = packageSink();
    const result = await publishProtectedSourceWithMedia(
      [covered],
      { id: 'protected.source', revision: 'r3', name: 'Protected source', trust: 'org' },
      {
        passphrase: PASSPHRASE,
        deriveArgon2id: fastDeriver,
        randomBytes: deterministicRandom(7),
        resolveAsset: async () => blob,
        sink: output.sink,
      }
    );

    expect(result.catalog.format).toBe(ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT);
    expect(result.catalog.entries[0].cover).toEqual({
      image: ref,
      focalPoint: { x: 0.2, y: 0.8 },
    });
    expect(result.catalog.entries[0].requiredAssets).toEqual([ref]);
    expect(result.catalog.assets[0]).toMatchObject({ assetRef: ref, mimeType: 'image/png' });

    const publicSurface = `${new TextDecoder().decode(output.files.get('index.json'))}\n${[
      ...output.files.keys(),
    ].join('\n')}`;
    expect(publicSurface).not.toContain(ref);
    expect(publicSurface).not.toContain('image/png');
    expect(publicSurface).not.toContain('covered-scenario');
  });

  it('refuses a cover whose bytes do not match its passive raster MIME', async () => {
    const blob = mediaBlob(
      new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      'image/png'
    );
    const hash = await hashBlob(blob);
    const ref = `asset:sha256-${hash}` as const;
    const covered = scenario('mislabeled-cover', ref);
    covered.meta.cover = { image: ref, focalPoint: { x: 0.5, y: 0.5 } };
    const output = packageSink();

    await expect(
      publishProtectedSourceWithMedia(
        [covered],
        { id: 'protected.source', revision: 'r3', name: 'Protected source' },
        {
          passphrase: PASSPHRASE,
          deriveArgon2id: fastDeriver,
          randomBytes: deterministicRandom(9),
          resolveAsset: async () => blob,
          sink: output.sink,
        }
      )
    ).rejects.toThrow(/cover is invalid/i);
    expect(output.abort).toHaveBeenCalledOnce();
    expect(output.files.size).toBe(0);
  });

  it('preserves asset refs inside the encrypted Scenario object', async () => {
    const blob = mediaBlob(new TextEncoder().encode('small protected media'));
    const hash = await hashBlob(blob);
    const ref = `asset:sha256-${hash}` as const;
    const output = packageSink();
    const result = await publishProtectedSourceWithMedia(
      [scenario('scenario-private', ref)],
      { id: 'protected.source', revision: 'r2', name: 'Protected source', trust: 'community' },
      {
        passphrase: PASSPHRASE,
        deriveArgon2id: fastDeriver,
        randomBytes: deterministicRandom(11),
        resolveAsset: async () => blob,
        sink: output.sink,
      }
    );
    const { rootKey, catalog } = await decryptCatalog(result, output.files);
    const descriptor = catalog.objects[0];
    const plaintext = await decryptMarketplaceObject({
      ciphertext: output.files.get(descriptor.path)!,
      plaintextSize: descriptor.plaintextSize,
      rootKey,
      rootSalt: decodeBase64Url(result.bootstrap.rootSalt),
      identity: {
        sourceId: result.bootstrap.sourceId,
        objectId: descriptor.objectId,
        kind: 'scenario',
      },
      noncePrefix: decodeBase64Url(descriptor.noncePrefix),
    });
    const decrypted = JSON.parse(new TextDecoder().decode(plaintext));
    expect(decrypted.scenario.nodes[0].data.video).toEqual({ src: ref, poster: ref });
  });

  it('fails publication without silently omitting missing or mismatched assets', async () => {
    const genuine = mediaBlob(new TextEncoder().encode('genuine'));
    const hash = await hashBlob(genuine);
    const ref = `asset:sha256-${hash}` as const;

    const missing = packageSink();
    await expect(
      publishProtectedSourceWithMedia(
        [scenario('missing-scenario', ref)],
        { id: 'protected.source', revision: 'r2', name: 'Protected source' },
        {
          passphrase: PASSPHRASE,
          deriveArgon2id: fastDeriver,
          randomBytes: deterministicRandom(),
          resolveAsset: async () => null,
          sink: missing.sink,
        }
      )
    ).rejects.toThrow(/Missing protected asset.*missing-scenario-start.*video.src/);
    expect(missing.abort).toHaveBeenCalledOnce();
    expect(missing.files.size).toBe(0);

    const mismatched = packageSink();
    await expect(
      publishProtectedSourceWithMedia(
        [scenario('mismatch-scenario', ref)],
        { id: 'protected.source', revision: 'r2', name: 'Protected source' },
        {
          passphrase: PASSPHRASE,
          deriveArgon2id: fastDeriver,
          randomBytes: deterministicRandom(),
          resolveAsset: async () => mediaBlob(new TextEncoder().encode('substituted')),
          sink: mismatched.sink,
        }
      )
    ).rejects.toThrow(/does not match its content address/);
    expect(mismatched.abort).toHaveBeenCalled();
    expect(mismatched.files.size).toBe(0);
  });

  it('rejects a non-raster cover before writing an encrypted package', async () => {
    const blob = mediaBlob(new TextEncoder().encode('video cover'), 'video/mp4');
    const hash = await hashBlob(blob);
    const ref = `asset:sha256-${hash}` as const;
    const covered = scenario('unsafe-cover', ref);
    covered.meta.cover = { image: ref };
    const output = packageSink();

    await expect(
      publishProtectedSourceWithMedia(
        [covered],
        { id: 'protected.source', revision: 'r3', name: 'Protected source' },
        {
          passphrase: PASSPHRASE,
          deriveArgon2id: fastDeriver,
          randomBytes: deterministicRandom(),
          resolveAsset: async () => blob,
          sink: output.sink,
        }
      )
    ).rejects.toThrow(/covers must be PNG, JPEG, WebP, or AVIF/);
    expect(output.abort).toHaveBeenCalledOnce();
    expect(output.files.size).toBe(0);
  });

  it('publishes a protected Image Scene raster as a required encrypted asset', async () => {
    const blob = pngBlob('protected Image Scene');
    const hash = await hashBlob(blob);
    const ref = `asset:sha256-${hash}` as const;
    const imageScenario = scenario('portable-image', ref);
    imageScenario.nodes[0].data.video = undefined;
    imageScenario.nodes[0].data.sceneMode = 'image';
    imageScenario.nodes[0].data.image = {
      v: 1,
      src: ref,
      accessibility: { kind: 'described', description: 'A server rack' },
    };
    const output = packageSink();
    const result = await publishProtectedSourceWithMedia(
      [imageScenario],
      { id: 'protected.source', revision: 'r-image', name: 'Protected source' },
      {
        passphrase: PASSPHRASE,
        deriveArgon2id: fastDeriver,
        randomBytes: deterministicRandom(),
        resolveAsset: async (requestedHash) => (requestedHash === hash ? blob : null),
        decodeImageDimensions: async () => ({ width: 1920, height: 1080 }),
        sink: output.sink,
      }
    );

    expect(result.catalog.entries[0].requiredAssets).toEqual([ref]);
    expect(result.catalog.assets[0]).toMatchObject({ assetRef: ref, mimeType: 'image/png' });
    const { rootKey, catalog } = await decryptCatalog(result, output.files);
    const descriptor = catalog.objects[0];
    const plaintext = await decryptMarketplaceObject({
      ciphertext: output.files.get(descriptor.path)!,
      plaintextSize: descriptor.plaintextSize,
      rootKey,
      rootSalt: decodeBase64Url(result.bootstrap.rootSalt),
      identity: {
        sourceId: result.bootstrap.sourceId,
        objectId: descriptor.objectId,
        kind: 'scenario',
      },
      noncePrefix: decodeBase64Url(descriptor.noncePrefix),
    });
    const decrypted = JSON.parse(new TextDecoder().decode(plaintext));
    expect(decrypted.scenario.nodes[0].data.image).toEqual(imageScenario.nodes[0].data.image);
  });

  it('rejects protected Image Scene rasters outside the decoded dimension limits', async () => {
    const blob = pngBlob('oversized decoded Image Scene');
    const hash = await hashBlob(blob);
    const ref = `asset:sha256-${hash}` as const;
    const imageScenario = scenario('oversized-image', ref);
    imageScenario.nodes[0].data.video = undefined;
    imageScenario.nodes[0].data.sceneMode = 'image';
    imageScenario.nodes[0].data.image = {
      v: 1,
      src: ref,
      accessibility: { kind: 'decorative' },
    };
    const output = packageSink();
    await expect(
      publishProtectedSourceWithMedia(
        [imageScenario],
        { id: 'protected.source', revision: 'r-image', name: 'Protected source' },
        {
          passphrase: PASSPHRASE,
          deriveArgon2id: fastDeriver,
          randomBytes: deterministicRandom(),
          resolveAsset: async () => blob,
          decodeImageDimensions: async () => ({ width: 9000, height: 100 }),
          sink: output.sink,
        }
      )
    ).rejects.toThrow(/dimension limits/);
    expect(output.abort).toHaveBeenCalledOnce();
  });

  it('applies passive-raster inspection to protected Image Scene assets (GIF is refused)', async () => {
    const gif = mediaBlob(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]), 'image/gif');
    const hash = await hashBlob(gif);
    const imageScenario = scenario('unsafe-image', `asset:sha256-${hash}`);
    imageScenario.nodes[0].data.video = undefined;
    imageScenario.nodes[0].data.sceneMode = 'image';
    imageScenario.nodes[0].data.image = {
      v: 1,
      src: `asset:sha256-${hash}`,
      accessibility: { kind: 'decorative' },
    };
    const output = packageSink();
    await expect(
      publishProtectedSourceWithMedia(
        [imageScenario],
        { id: 'protected.source', revision: 'r-image', name: 'Protected source' },
        {
          passphrase: PASSPHRASE,
          deriveArgon2id: fastDeriver,
          randomBytes: deterministicRandom(),
          resolveAsset: async () => gif,
          sink: output.sink,
        }
      )
    ).rejects.toThrow(/Protected Image Scene raster is invalid/);
    expect(output.abort).toHaveBeenCalledOnce();
  });

  it('rejects active MIME types and cancellation with no completed package', async () => {
    const svg = mediaBlob(new TextEncoder().encode('<svg/>'), 'image/svg+xml');
    const hash = await hashBlob(svg);
    const output = packageSink();
    const deriveArgon2id = vi.fn(fastDeriver);
    await expect(
      publishProtectedSourceWithMedia(
        [scenario('unsafe-media', `asset:sha256-${hash}`)],
        { id: 'protected.source', revision: 'r2', name: 'Protected source' },
        {
          passphrase: PASSPHRASE,
          deriveArgon2id,
          randomBytes: deterministicRandom(),
          resolveAsset: async () => svg,
          sink: output.sink,
        }
      )
    ).rejects.toThrow(/MIME type/);
    expect(deriveArgon2id).not.toHaveBeenCalled();
    expect(output.abort).toHaveBeenCalledOnce();
    expect(output.files.size).toBe(0);

    const cancelled = packageSink();
    const controller = new AbortController();
    controller.abort();
    await expect(
      publishProtectedSourceWithMedia(
        [scenario('cancelled', `asset:sha256-${hash}`)],
        { id: 'protected.source', revision: 'r2', name: 'Protected source' },
        {
          passphrase: PASSPHRASE,
          deriveArgon2id: fastDeriver,
          randomBytes: deterministicRandom(),
          resolveAsset: async () => svg,
          sink: cancelled.sink,
          signal: controller.signal,
        }
      )
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelled.abort).toHaveBeenCalledOnce();
    expect(cancelled.files.size).toBe(0);
  });
});
