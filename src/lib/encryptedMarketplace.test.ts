import { describe, expect, it, vi } from 'vitest';
import {
  AES_GCM_TAG_BYTES,
  ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
  ENCRYPTED_MARKETPLACE_FORMAT,
  ENCRYPTED_MARKETPLACE_MAX_BOOTSTRAP_BYTES,
  ENCRYPTED_MARKETPLACE_MAX_KEY_SLOTS,
  ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES,
  ENCRYPTED_MARKETPLACE_ROOT_SALT_BYTES,
  EncryptedMarketplaceAuthenticationError,
  canonicalEncryptedMarketplaceBootstrapBytes,
  decodeBase64Url,
  decryptMarketplaceObject,
  encodeBase64Url,
  encryptedObjectCiphertextSize,
  encryptMarketplaceObject,
  generateCatalogRootKey,
  generateMarketplaceRootSalt,
  marketplaceChunkAad,
  marketplaceChunkNonce,
  objectChunkCount,
  parseEncryptedMarketplaceBootstrap,
  parseEncryptedMarketplaceBootstrapForTransform,
  unwrapCatalogRootKey,
  validateEncryptedMarketplaceBootstrap,
  wrapCatalogRootKey,
  type EncryptedMarketplaceBootstrap,
  type MarketplaceObjectIdentity,
  type PasswordKeySlot,
} from './encryptedMarketplace';
import {
  DEFAULT_ARGON2ID_PARAMETERS,
  normalizeMarketplacePassphrase,
  type Argon2idDeriver,
} from './encryptedMarketplaceArgon2';

const identity: MarketplaceObjectIdentity = {
  sourceId: 'source.example',
  objectId: 'object-001',
  kind: 'scenario',
};
const fixedRootKey = Uint8Array.from({ length: ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES }, (_, i) => i);
const fixedRootSalt = Uint8Array.from(
  { length: ENCRYPTED_MARKETPLACE_ROOT_SALT_BYTES },
  (_, i) => 255 - i
);
const fixedNoncePrefix = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]);
const fixedKdfSalt = new Uint8Array(16).fill(0x11);
const fixedWrapNonce = new Uint8Array(12).fill(0x22);

const fastDeriver: Argon2idDeriver = async ({ passphrase, salt }) => {
  const password = normalizeMarketplacePassphrase(passphrase);
  const input = new Uint8Array(password.byteLength + salt.byteLength);
  input.set(password);
  input.set(salt, password.byteLength);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(input).buffer));
};

function bytes(length: number, seed = 17): Uint8Array {
  const result = new Uint8Array(length);
  let state = seed >>> 0;
  for (let index = 0; index < result.length; index += 1) {
    state = (state * 1664525 + 1013904223) >>> 0;
    result[index] = state & 0xff;
  }
  return result;
}

function hex(value: Uint8Array): string {
  return [...value].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(value: Uint8Array): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(value).buffer)));
}

async function deterministicSlot(): Promise<PasswordKeySlot> {
  return wrapCatalogRootKey(
    {
      sourceId: identity.sourceId,
      slotId: 'password-primary',
      passphrase: 'correct horse battery staple',
      rootKey: fixedRootKey,
      parameters: DEFAULT_ARGON2ID_PARAMETERS,
      salt: fixedKdfSalt,
      nonce: fixedWrapNonce,
    },
    fastDeriver
  );
}

async function validBootstrap(): Promise<EncryptedMarketplaceBootstrap> {
  return {
    format: ENCRYPTED_MARKETPLACE_FORMAT,
    sourceId: identity.sourceId,
    revision: '2026-07-campaign',
    rootSalt: encodeBase64Url(fixedRootSalt),
    keySlots: [await deterministicSlot()],
    catalog: {
      objectId: 'catalog-opaque-id',
      kind: 'catalog',
      url: 'objects/catalog-opaque-id.cynenc',
      plaintextSize: 31,
      ciphertextSize: 31 + AES_GCM_TAG_BYTES,
      ciphertextSha256: 'ab'.repeat(32),
      chunkSize: ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
      chunkCount: 1,
      noncePrefix: encodeBase64Url(fixedNoncePrefix),
    },
  };
}

describe('encrypted marketplace bootstrap validation', () => {
  it('accepts a bounded v1 bootstrap and canonicalizes its encodings', async () => {
    const bootstrap = await validBootstrap();
    const validated = validateEncryptedMarketplaceBootstrap(bootstrap);
    expect(validated).toEqual(bootstrap);
    expect(parseEncryptedMarketplaceBootstrap(JSON.stringify(bootstrap))).toEqual(bootstrap);
  });

  it('produces domain-separated canonical bytes independent of key order or signature', async () => {
    const bootstrap = await validBootstrap();
    const withSignature: EncryptedMarketplaceBootstrap = {
      signature: { algorithm: 'Ed25519', value: 'cd'.repeat(64), keyId: 'publisher-1' },
      catalog: { ...bootstrap.catalog },
      keySlots: bootstrap.keySlots.map((slot) => ({ ...slot })),
      rootSalt: bootstrap.rootSalt,
      revision: bootstrap.revision,
      sourceId: bootstrap.sourceId,
      format: bootstrap.format,
    };

    const canonical = canonicalEncryptedMarketplaceBootstrapBytes(withSignature);
    expect(canonical).toEqual(canonicalEncryptedMarketplaceBootstrapBytes(bootstrap));
    expect(new TextDecoder().decode(canonical)).toContain(
      'cynario\0encrypted-marketplace-bootstrap-signature\0v1\0'
    );
    expect(await sha256Hex(canonical)).toBe(
      '61a6cc5645990ab75804acad7bb3a23ff3e16e4532efc7190b50e02109606365'
    );
  });

  it('keeps lifecycle outside bootstrap v1 because unknown fields are dropped before signing', async () => {
    const bootstrap = await validBootstrap();
    const injected = {
      ...bootstrap,
      lifecycle: { state: 'withdrawn' },
    };
    const validated = validateEncryptedMarketplaceBootstrap(injected);
    expect(validated).toEqual(bootstrap);
    expect(validated).not.toHaveProperty('lifecycle');
    expect(
      canonicalEncryptedMarketplaceBootstrapBytes(injected as EncryptedMarketplaceBootstrap)
    ).toEqual(canonicalEncryptedMarketplaceBootstrapBytes(bootstrap));
    expect(parseEncryptedMarketplaceBootstrap(JSON.stringify(bootstrap))).toEqual(bootstrap);
  });

  it('uses an exact shape only for transformation intake while consumers remain forward-compatible', async () => {
    const bootstrap = await validBootstrap();
    const signed = {
      ...bootstrap,
      signature: { algorithm: 'Ed25519', value: 'cd'.repeat(64), keyId: 'publisher-1' },
    } as const;
    const fixtures: Array<{ label: string; value: Record<string, unknown> }> = [
      { label: 'bootstrap', value: { ...bootstrap, futureBootstrap: true } },
      {
        label: 'key slot',
        value: {
          ...bootstrap,
          keySlots: [{ ...bootstrap.keySlots[0], futureSlot: true }],
        },
      },
      {
        label: 'KDF',
        value: {
          ...bootstrap,
          keySlots: [
            {
              ...bootstrap.keySlots[0],
              kdf: { ...bootstrap.keySlots[0].kdf, futureKdf: true },
            },
          ],
        },
      },
      {
        label: 'wrap',
        value: {
          ...bootstrap,
          keySlots: [
            {
              ...bootstrap.keySlots[0],
              wrap: { ...bootstrap.keySlots[0].wrap, futureWrap: true },
            },
          ],
        },
      },
      {
        label: 'catalog',
        value: { ...bootstrap, catalog: { ...bootstrap.catalog, future: true } },
      },
      {
        label: 'signature',
        value: { ...signed, signature: { ...signed.signature, futureSignature: true } },
      },
    ];

    for (const fixture of fixtures) {
      const text = JSON.stringify(fixture.value);
      expect(parseEncryptedMarketplaceBootstrap(text), fixture.label).toEqual(
        fixture.label === 'signature' ? signed : bootstrap
      );
      expect(() => parseEncryptedMarketplaceBootstrapForTransform(text), fixture.label).toThrow(
        /unsupported field/
      );
    }
    expect(parseEncryptedMarketplaceBootstrapForTransform(JSON.stringify(signed))).toEqual(signed);
  });

  it('refuses unsupported major versions', async () => {
    const bootstrap = await validBootstrap();
    expect(() =>
      validateEncryptedMarketplaceBootstrap({ ...bootstrap, format: 'encrypted-marketplace/2' })
    ).toThrow(expect.objectContaining({ code: 'unsupported-version' }));
  });

  it('rejects too many key slots', async () => {
    const bootstrap = await validBootstrap();
    expect(() =>
      validateEncryptedMarketplaceBootstrap({
        ...bootstrap,
        keySlots: Array.from({ length: ENCRYPTED_MARKETPLACE_MAX_KEY_SLOTS + 1 }, (_, index) => ({
          ...bootstrap.keySlots[0],
          id: `slot-${index}`,
        })),
      })
    ).toThrow(expect.objectContaining({ code: 'invalid-key-slot' }));
  });

  it.each([
    { memoryKiB: 19 * 1024 - 1 },
    { memoryKiB: 128 * 1024 + 1 },
    { iterations: 1 },
    { iterations: 7 },
    { parallelism: 0 },
    { parallelism: 5 },
    { version: 16 },
    { hashLength: 64 },
  ])('rejects hostile KDF parameters in the bootstrap: %o', async (override) => {
    const bootstrap = await validBootstrap();
    const slot = bootstrap.keySlots[0];
    expect(() =>
      validateEncryptedMarketplaceBootstrap({
        ...bootstrap,
        keySlots: [{ ...slot, kdf: { ...slot.kdf, ...override } }],
      })
    ).toThrow(expect.objectContaining({ code: 'invalid-kdf' }));
  });

  it('rejects hostile KDF parameters before invoking the injected deriver', async () => {
    const slot = await deterministicSlot();
    const derive = vi.fn(fastDeriver);
    await expect(
      unwrapCatalogRootKey(
        {
          sourceId: identity.sourceId,
          passphrase: 'correct horse battery staple',
          slot: { ...slot, kdf: { ...slot.kdf, memoryKiB: 18 * 1024 } },
        },
        derive
      )
    ).rejects.toThrow();
    expect(derive).not.toHaveBeenCalled();
  });

  it('rejects inconsistent object framing and non-HTTP object URLs', async () => {
    const bootstrap = await validBootstrap();
    expect(() =>
      validateEncryptedMarketplaceBootstrap({
        ...bootstrap,
        catalog: { ...bootstrap.catalog, chunkCount: 2 },
      })
    ).toThrow(expect.objectContaining({ code: 'invalid-object' }));
    expect(() =>
      validateEncryptedMarketplaceBootstrap({
        ...bootstrap,
        catalog: { ...bootstrap.catalog, url: 'javascript:alert(1)' },
      })
    ).toThrow(expect.objectContaining({ code: 'invalid-object' }));
  });

  it('enforces the bootstrap byte ceiling before JSON parsing', () => {
    const oversized = `{"padding":"${'x'.repeat(ENCRYPTED_MARKETPLACE_MAX_BOOTSTRAP_BYTES)}"}`;
    expect(() => parseEncryptedMarketplaceBootstrap(oversized)).toThrow(
      expect.objectContaining({ code: 'bootstrap-too-large' })
    );
  });

  it('rejects non-canonical or malformed base64url fields', async () => {
    const bootstrap = await validBootstrap();
    expect(() =>
      validateEncryptedMarketplaceBootstrap({ ...bootstrap, rootSalt: `${bootstrap.rootSalt}=` })
    ).toThrow();
    expect(() => decodeBase64Url('a')).toThrow();
  });
});

describe('catalog root-key wrapping', () => {
  it('wraps and unwraps a random root key with AES-256-GCM', async () => {
    const rootKey = generateCatalogRootKey();
    const slot = await wrapCatalogRootKey(
      {
        sourceId: identity.sourceId,
        slotId: 'random-slot',
        passphrase: '  whitespace is significant  ',
        rootKey,
      },
      fastDeriver
    );
    const unwrapped = await unwrapCatalogRootKey(
      {
        sourceId: identity.sourceId,
        passphrase: '  whitespace is significant  ',
        slot,
      },
      fastDeriver
    );
    expect(unwrapped).toEqual(rootKey);
  });

  it('matches the deterministic wrapped-root-key format vector', async () => {
    const slot = await deterministicSlot();
    expect(slot.wrap.ciphertext).toBe(
      'tuUF0aZsuoK1XWSLhvt8w-8vfkby-PzkzUJW7wOMIo-i8ACsxivwL86cAGJdfvdH'
    );
    expect(
      await unwrapCatalogRootKey(
        {
          sourceId: identity.sourceId,
          passphrase: 'correct horse battery staple',
          slot,
        },
        fastDeriver
      )
    ).toEqual(fixedRootKey);
  });

  it('fails closed for a wrong password, tampering, or changed bound metadata', async () => {
    const slot = await deterministicSlot();
    await expect(
      unwrapCatalogRootKey(
        { sourceId: identity.sourceId, passphrase: 'wrong password', slot },
        fastDeriver
      )
    ).rejects.toBeInstanceOf(EncryptedMarketplaceAuthenticationError);

    const tampered = decodeBase64Url(slot.wrap.ciphertext);
    tampered[tampered.length - 1] ^= 1;
    await expect(
      unwrapCatalogRootKey(
        {
          sourceId: identity.sourceId,
          passphrase: 'correct horse battery staple',
          slot: { ...slot, wrap: { ...slot.wrap, ciphertext: encodeBase64Url(tampered) } },
        },
        fastDeriver
      )
    ).rejects.toBeInstanceOf(EncryptedMarketplaceAuthenticationError);

    await expect(
      unwrapCatalogRootKey(
        {
          sourceId: 'different-source',
          passphrase: 'correct horse battery staple',
          slot,
        },
        fastDeriver
      )
    ).rejects.toBeInstanceOf(EncryptedMarketplaceAuthenticationError);
  });
});

describe('HKDF object keys and independently authenticated chunks', () => {
  it.each([
    0,
    1,
    63,
    ENCRYPTED_MARKETPLACE_CHUNK_BYTES - 1,
    ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
    ENCRYPTED_MARKETPLACE_CHUNK_BYTES + 47,
  ])('round-trips boundary plaintext of %i bytes', async (length) => {
    const plaintext = bytes(length, length + 3);
    const encrypted = await encryptMarketplaceObject({
      plaintext,
      rootKey: fixedRootKey,
      rootSalt: fixedRootSalt,
      identity,
    });
    expect(encrypted.ciphertext).toHaveLength(encryptedObjectCiphertextSize(length));
    expect(encrypted.chunkCount).toBe(objectChunkCount(length));
    await expect(
      decryptMarketplaceObject({
        ciphertext: encrypted.ciphertext,
        plaintextSize: length,
        rootKey: fixedRootKey,
        rootSalt: fixedRootSalt,
        identity,
        noncePrefix: encrypted.noncePrefix,
      })
    ).resolves.toEqual(plaintext);
  });

  it('round-trips randomized keys, salts, identities, nonces, lengths, and plaintext', async () => {
    for (let iteration = 0; iteration < 12; iteration += 1) {
      const randomLength = crypto.getRandomValues(new Uint32Array(1))[0] % 65_537;
      const plaintext = crypto.getRandomValues(new Uint8Array(randomLength));
      const randomIdentity = {
        sourceId: `random-source-${crypto.randomUUID()}`,
        objectId: `random-object-${crypto.randomUUID()}`,
        kind: iteration % 2 === 0 ? 'scenario' : 'asset',
      };
      const rootKey = generateCatalogRootKey();
      const rootSalt = generateMarketplaceRootSalt();
      const encrypted = await encryptMarketplaceObject({
        plaintext,
        rootKey,
        rootSalt,
        identity: randomIdentity,
      });
      const decrypted = await decryptMarketplaceObject({
        ciphertext: encrypted.ciphertext,
        plaintextSize: plaintext.length,
        rootKey,
        rootSalt,
        identity: randomIdentity,
        noncePrefix: encrypted.noncePrefix,
      });
      expect(decrypted).toEqual(plaintext);
    }
  });

  it('matches a deterministic HKDF/AES-GCM object format vector', async () => {
    const encrypted = await encryptMarketplaceObject({
      plaintext: new TextEncoder().encode('known marketplace object'),
      rootKey: fixedRootKey,
      rootSalt: fixedRootSalt,
      identity,
      noncePrefix: fixedNoncePrefix,
    });
    expect(hex(encrypted.ciphertext)).toBe(
      '5b5133a4ca7f9468d3bf70553ffdfa0c3660904d1db96d2ef83ce65ce010813eb171422cd210ec9f'
    );
  });

  it('binds source, object ID, kind, total size, chunk index, and chunk length in AAD', () => {
    const base = marketplaceChunkAad(identity, 100, 0, 100);
    const variants = [
      marketplaceChunkAad({ ...identity, sourceId: 'other-source' }, 100, 0, 100),
      marketplaceChunkAad({ ...identity, objectId: 'other-object' }, 100, 0, 100),
      marketplaceChunkAad({ ...identity, kind: 'catalog' }, 100, 0, 100),
      marketplaceChunkAad(identity, 101, 0, 100),
      marketplaceChunkAad(identity, 100, 1, 100),
      marketplaceChunkAad(identity, 100, 0, 99),
    ];
    for (const variant of variants) expect(variant).not.toEqual(base);
  });

  it('uses unique per-chunk nonces from the 8-byte prefix and big-endian index', () => {
    const seen = new Set<string>();
    for (let index = 0; index < 10_000; index += 1) {
      const nonce = marketplaceChunkNonce(fixedNoncePrefix, index);
      expect(nonce.subarray(0, 8)).toEqual(fixedNoncePrefix);
      seen.add(hex(nonce));
    }
    expect(seen.size).toBe(10_000);
    expect(hex(marketplaceChunkNonce(fixedNoncePrefix, 1))).toBe('000102030405060700000001');
  });

  it('uses unique random nonce prefixes across independently encrypted objects', async () => {
    const prefixes = new Set<string>();
    for (let index = 0; index < 64; index += 1) {
      const encrypted = await encryptMarketplaceObject({
        plaintext: new Uint8Array([index]),
        rootKey: fixedRootKey,
        rootSalt: fixedRootSalt,
        identity: { ...identity, objectId: `object-${index}` },
      });
      prefixes.add(hex(encrypted.noncePrefix));
    }
    expect(prefixes.size).toBe(64);
  });

  it('derives distinct per-object keys through bound HKDF info', async () => {
    const plaintext = new TextEncoder().encode('same plaintext');
    const first = await encryptMarketplaceObject({
      plaintext,
      rootKey: fixedRootKey,
      rootSalt: fixedRootSalt,
      identity,
      noncePrefix: fixedNoncePrefix,
    });
    const second = await encryptMarketplaceObject({
      plaintext,
      rootKey: fixedRootKey,
      rootSalt: fixedRootSalt,
      identity: { ...identity, objectId: 'object-002' },
      noncePrefix: fixedNoncePrefix,
    });
    expect(second.ciphertext).not.toEqual(first.ciphertext);
  });

  it('rejects ciphertext tampering and descriptor identity changes', async () => {
    const plaintext = bytes(ENCRYPTED_MARKETPLACE_CHUNK_BYTES + 32);
    const encrypted = await encryptMarketplaceObject({
      plaintext,
      rootKey: fixedRootKey,
      rootSalt: fixedRootSalt,
      identity,
      noncePrefix: fixedNoncePrefix,
    });

    for (const offset of [0, ENCRYPTED_MARKETPLACE_CHUNK_BYTES, encrypted.ciphertext.length - 1]) {
      const tampered = new Uint8Array(encrypted.ciphertext);
      tampered[offset] ^= 1;
      await expect(
        decryptMarketplaceObject({
          ciphertext: tampered,
          plaintextSize: plaintext.length,
          rootKey: fixedRootKey,
          rootSalt: fixedRootSalt,
          identity,
          noncePrefix: fixedNoncePrefix,
        })
      ).rejects.toBeInstanceOf(EncryptedMarketplaceAuthenticationError);
    }

    await expect(
      decryptMarketplaceObject({
        ciphertext: encrypted.ciphertext,
        plaintextSize: plaintext.length,
        rootKey: fixedRootKey,
        rootSalt: fixedRootSalt,
        identity: { ...identity, kind: 'catalog' },
        noncePrefix: fixedNoncePrefix,
      })
    ).rejects.toBeInstanceOf(EncryptedMarketplaceAuthenticationError);
  });

  it('rejects truncation before attempting chunk decryption', async () => {
    const plaintext = bytes(2048);
    const encrypted = await encryptMarketplaceObject({
      plaintext,
      rootKey: fixedRootKey,
      rootSalt: fixedRootSalt,
      identity,
    });
    await expect(
      decryptMarketplaceObject({
        ciphertext: encrypted.ciphertext.subarray(0, encrypted.ciphertext.length - 1),
        plaintextSize: plaintext.length,
        rootKey: fixedRootKey,
        rootSalt: fixedRootSalt,
        identity,
        noncePrefix: encrypted.noncePrefix,
      })
    ).rejects.toThrow('truncated');
  });

  it('rejects reordered independently authenticated chunks', async () => {
    const plaintext = bytes(ENCRYPTED_MARKETPLACE_CHUNK_BYTES * 2 + 19);
    const encrypted = await encryptMarketplaceObject({
      plaintext,
      rootKey: fixedRootKey,
      rootSalt: fixedRootSalt,
      identity,
      noncePrefix: fixedNoncePrefix,
    });
    const fullCiphertextChunk = ENCRYPTED_MARKETPLACE_CHUNK_BYTES + AES_GCM_TAG_BYTES;
    const reordered = new Uint8Array(encrypted.ciphertext);
    reordered.set(encrypted.ciphertext.subarray(fullCiphertextChunk, fullCiphertextChunk * 2), 0);
    reordered.set(encrypted.ciphertext.subarray(0, fullCiphertextChunk), fullCiphertextChunk);

    await expect(
      decryptMarketplaceObject({
        ciphertext: reordered,
        plaintextSize: plaintext.length,
        rootKey: fixedRootKey,
        rootSalt: fixedRootSalt,
        identity,
        noncePrefix: fixedNoncePrefix,
      })
    ).rejects.toBeInstanceOf(EncryptedMarketplaceAuthenticationError);
  });

  it('generates correctly sized random root material', () => {
    const rootKeys = Array.from({ length: 32 }, () => generateCatalogRootKey());
    const rootSalts = Array.from({ length: 32 }, () => generateMarketplaceRootSalt());
    expect(rootKeys.every((key) => key.length === ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES)).toBe(true);
    expect(rootSalts.every((salt) => salt.length === ENCRYPTED_MARKETPLACE_ROOT_SALT_BYTES)).toBe(
      true
    );
    expect(new Set(rootKeys.map(hex)).size).toBe(rootKeys.length);
    expect(new Set(rootSalts.map(hex)).size).toBe(rootSalts.length);
  });
});
