import {
  ARGON2_OUTPUT_BYTES,
  ARGON2_SALT_BYTES,
  ARGON2_VERSION_13,
  DEFAULT_ARGON2ID_PARAMETERS,
  assertMarketplaceArgon2idInput,
  assertMarketplaceArgon2idParameters,
  type Argon2idDeriver,
  type Argon2idParameters,
} from './encryptedMarketplaceArgon2';
import { canonicalJson } from './canonicalJson';

type AesKeyUsage = 'encrypt' | 'decrypt';

/** Non-extractable browser capability preferred by consumers; publishers use raw bytes. */
export type MarketplaceRootKey = Uint8Array | CryptoKey;

export const ENCRYPTED_MARKETPLACE_FORMAT = 'encrypted-marketplace/1' as const;
export const ENCRYPTED_OBJECT_FORMAT = 'encrypted-marketplace-object/1' as const;
export const ENCRYPTED_MARKETPLACE_MAX_BOOTSTRAP_BYTES = 256 * 1024;
export const ENCRYPTED_MARKETPLACE_MAX_KEY_SLOTS = 8;
export const ENCRYPTED_MARKETPLACE_CHUNK_BYTES = 1024 * 1024;
export const ENCRYPTED_MARKETPLACE_MAX_CATALOG_BYTES = 5 * 1024 * 1024;
export const ENCRYPTED_MARKETPLACE_MAX_OBJECT_BYTES = 25 * 1024 * 1024;
/** Wire-level ceiling for streamed objects: at most uint32-max 1 MiB chunks. */
export const ENCRYPTED_MARKETPLACE_MAX_STREAM_BYTES =
  ENCRYPTED_MARKETPLACE_CHUNK_BYTES * 0xffffffff;
export const ENCRYPTED_MARKETPLACE_MAX_URL_LENGTH = 2048;
export const ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES = 32;
export const ENCRYPTED_MARKETPLACE_ROOT_SALT_BYTES = 32;
export const ENCRYPTED_MARKETPLACE_NONCE_PREFIX_BYTES = 8;
export const AES_GCM_NONCE_BYTES = 12;
export const AES_GCM_TAG_BYTES = 16;

const textEncoder = new TextEncoder();
const BOOTSTRAP_SIGNATURE_DOMAIN = textEncoder.encode(
  'cynario\0encrypted-marketplace-bootstrap-signature\0v1\0'
);
const KEY_SLOT_WRAP_DOMAIN = textEncoder.encode(
  'cynario\0encrypted-marketplace-root-key-wrap\0v1\0'
);
const OBJECT_KEY_DOMAIN = textEncoder.encode('cynario\0encrypted-marketplace-object-key\0v1\0');
const OBJECT_CHUNK_DOMAIN = textEncoder.encode('cynario\0encrypted-marketplace-object-chunk\0v1\0');

export interface PasswordKeySlot {
  id: string;
  kind: 'password';
  kdf: {
    algorithm: 'argon2id';
    version: typeof ARGON2_VERSION_13;
    memoryKiB: number;
    iterations: number;
    parallelism: number;
    hashLength: typeof ARGON2_OUTPUT_BYTES;
    salt: string;
  };
  wrap: {
    algorithm: 'A256GCM';
    nonce: string;
    ciphertext: string;
  };
}

export interface EncryptedMarketplaceObjectDescriptor {
  objectId: string;
  kind: string;
  url: string;
  plaintextSize: number;
  ciphertextSize: number;
  ciphertextSha256: string;
  chunkSize: typeof ENCRYPTED_MARKETPLACE_CHUNK_BYTES;
  chunkCount: number;
  noncePrefix: string;
}

export interface EncryptedMarketplaceSignature {
  algorithm: 'Ed25519';
  value: string;
  keyId?: string;
}

export interface EncryptedMarketplaceBootstrap {
  format: typeof ENCRYPTED_MARKETPLACE_FORMAT;
  sourceId: string;
  revision: string;
  rootSalt: string;
  keySlots: PasswordKeySlot[];
  catalog: EncryptedMarketplaceObjectDescriptor & { kind: 'catalog' };
  signature?: EncryptedMarketplaceSignature;
}

export interface MarketplaceObjectIdentity {
  sourceId: string;
  objectId: string;
  kind: string;
}

export interface EncryptedMarketplaceObject {
  format: typeof ENCRYPTED_OBJECT_FORMAT;
  plaintextSize: number;
  ciphertext: Uint8Array;
  chunkSize: typeof ENCRYPTED_MARKETPLACE_CHUNK_BYTES;
  chunkCount: number;
  noncePrefix: Uint8Array;
}

export type EncryptedMarketplaceValidationCode =
  | 'invalid-bootstrap'
  | 'unsupported-version'
  | 'bootstrap-too-large'
  | 'invalid-kdf'
  | 'invalid-key-slot'
  | 'invalid-object';

export class EncryptedMarketplaceValidationError extends Error {
  constructor(
    public readonly code: EncryptedMarketplaceValidationCode,
    message: string
  ) {
    super(message);
    this.name = 'EncryptedMarketplaceValidationError';
  }
}

export class EncryptedMarketplaceAuthenticationError extends Error {
  constructor(message = 'Encrypted marketplace authentication failed') {
    super(message);
    this.name = 'EncryptedMarketplaceAuthenticationError';
  }
}

export function parseEncryptedMarketplaceBootstrap(
  input: string | Uint8Array
): EncryptedMarketplaceBootstrap {
  return validateEncryptedMarketplaceBootstrap(parseEncryptedMarketplaceBootstrapValue(input));
}

/**
 * Transformation-only intake. Consumers intentionally ignore future fields,
 * but a publisher rewrite must refuse anything it cannot preserve exactly.
 */
export function parseEncryptedMarketplaceBootstrapForTransform(
  input: string | Uint8Array
): EncryptedMarketplaceBootstrap {
  const parsed = parseEncryptedMarketplaceBootstrapValue(input);
  assertExactBootstrapShape(parsed);
  return validateEncryptedMarketplaceBootstrap(parsed);
}

function parseEncryptedMarketplaceBootstrapValue(input: string | Uint8Array): unknown {
  const bytes =
    typeof input === 'string'
      ? textEncoder.encode(input)
      : isUint8Array(input)
        ? input
        : new Uint8Array();
  if (bytes.byteLength > ENCRYPTED_MARKETPLACE_MAX_BOOTSTRAP_BYTES) {
    throw new EncryptedMarketplaceValidationError(
      'bootstrap-too-large',
      'Encrypted marketplace bootstrap exceeds the byte limit'
    );
  }

  let text: string;
  try {
    text =
      typeof input === 'string' ? input : new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new EncryptedMarketplaceValidationError(
      'invalid-bootstrap',
      'Encrypted marketplace bootstrap is not valid UTF-8'
    );
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new EncryptedMarketplaceValidationError(
      'invalid-bootstrap',
      'Encrypted marketplace bootstrap is not valid JSON'
    );
  }
}

const BOOTSTRAP_KEYS = [
  'format',
  'sourceId',
  'revision',
  'rootSalt',
  'keySlots',
  'catalog',
  'signature',
] as const;
const KEY_SLOT_KEYS = ['id', 'kind', 'kdf', 'wrap'] as const;
const KDF_KEYS = [
  'algorithm',
  'version',
  'memoryKiB',
  'iterations',
  'parallelism',
  'hashLength',
  'salt',
] as const;
const WRAP_KEYS = ['algorithm', 'nonce', 'ciphertext'] as const;
const OBJECT_DESCRIPTOR_KEYS = [
  'objectId',
  'kind',
  'url',
  'plaintextSize',
  'ciphertextSize',
  'ciphertextSha256',
  'chunkSize',
  'chunkCount',
  'noncePrefix',
] as const;
const BOOTSTRAP_SIGNATURE_KEYS = ['algorithm', 'value', 'keyId'] as const;

function assertExactBootstrapShape(value: unknown): void {
  const bootstrap = requireOnlyAllowedKeys(value, 'bootstrap', BOOTSTRAP_KEYS);
  if (Array.isArray(bootstrap.keySlots)) {
    for (const value of bootstrap.keySlots) {
      const slot = requireOnlyAllowedKeys(value, 'key slot', KEY_SLOT_KEYS);
      requireOnlyAllowedKeys(slot.kdf, 'key slot KDF', KDF_KEYS);
      requireOnlyAllowedKeys(slot.wrap, 'root-key wrap', WRAP_KEYS);
    }
  }
  requireOnlyAllowedKeys(bootstrap.catalog, 'catalog descriptor', OBJECT_DESCRIPTOR_KEYS);
  if (bootstrap.signature !== undefined) {
    requireOnlyAllowedKeys(bootstrap.signature, 'signature', BOOTSTRAP_SIGNATURE_KEYS);
  }
}

function requireOnlyAllowedKeys(
  value: unknown,
  name: string,
  allowedKeys: readonly string[]
): Record<string, unknown> {
  const record = requireRecord(value, name);
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw validationError('invalid-bootstrap', `${name} contains an unsupported field`);
    }
  }
  return record;
}

export function validateEncryptedMarketplaceBootstrap(
  value: unknown
): EncryptedMarketplaceBootstrap {
  const bootstrap = requireRecord(value, 'bootstrap');
  if (bootstrap.format !== ENCRYPTED_MARKETPLACE_FORMAT) {
    const code =
      typeof bootstrap.format === 'string' && bootstrap.format.startsWith('encrypted-marketplace/')
        ? 'unsupported-version'
        : 'invalid-bootstrap';
    throw new EncryptedMarketplaceValidationError(code, 'Unsupported encrypted marketplace format');
  }

  const sourceId = requireSafeString(bootstrap.sourceId, 'sourceId', 256);
  const revision = requireSafeString(bootstrap.revision, 'revision', 256);
  const rootSalt = requireBase64UrlBytes(
    bootstrap.rootSalt,
    ENCRYPTED_MARKETPLACE_ROOT_SALT_BYTES,
    'rootSalt'
  );
  if (!Array.isArray(bootstrap.keySlots)) {
    throw validationError('invalid-key-slot', 'keySlots must be an array');
  }
  if (
    bootstrap.keySlots.length < 1 ||
    bootstrap.keySlots.length > ENCRYPTED_MARKETPLACE_MAX_KEY_SLOTS
  ) {
    throw validationError('invalid-key-slot', 'keySlots count is outside the supported range');
  }

  const keySlots = bootstrap.keySlots.map((slot) => validatePasswordKeySlot(slot, sourceId));
  const slotIds = new Set(keySlots.map((slot) => slot.id));
  if (slotIds.size !== keySlots.length) {
    throw validationError('invalid-key-slot', 'key slot IDs must be unique');
  }

  const catalog = validateEncryptedMarketplaceObjectDescriptor(
    bootstrap.catalog,
    'catalog'
  ) as EncryptedMarketplaceObjectDescriptor & {
    kind: 'catalog';
  };
  if (catalog.plaintextSize > ENCRYPTED_MARKETPLACE_MAX_CATALOG_BYTES) {
    throw validationError('invalid-object', 'Catalog plaintext exceeds the supported limit');
  }

  const signature =
    bootstrap.signature === undefined ? undefined : validateBootstrapSignature(bootstrap.signature);

  return {
    format: ENCRYPTED_MARKETPLACE_FORMAT,
    sourceId,
    revision,
    rootSalt: encodeBase64Url(rootSalt),
    keySlots,
    catalog,
    ...(signature ? { signature } : {}),
  };
}

export function canonicalEncryptedMarketplaceBootstrapBytes(
  bootstrap: EncryptedMarketplaceBootstrap
): Uint8Array {
  const validated = validateEncryptedMarketplaceBootstrap(bootstrap);
  const unsignedBootstrap: Record<string, unknown> = { ...validated };
  delete unsignedBootstrap.signature;
  return domainSeparatedCanonicalBytes(BOOTSTRAP_SIGNATURE_DOMAIN, unsignedBootstrap);
}

export function generateCatalogRootKey(): Uint8Array {
  return secureRandomBytes(ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES);
}

export function generateMarketplaceRootSalt(): Uint8Array {
  return secureRandomBytes(ENCRYPTED_MARKETPLACE_ROOT_SALT_BYTES);
}

export async function wrapCatalogRootKey(
  input: {
    sourceId: string;
    slotId: string;
    passphrase: string;
    rootKey: Uint8Array;
    parameters?: Argon2idParameters;
    salt?: Uint8Array;
    nonce?: Uint8Array;
  },
  deriveArgon2id: Argon2idDeriver
): Promise<PasswordKeySlot> {
  const sourceId = requireSafeString(input.sourceId, 'sourceId', 256);
  const slotId = requireSafeString(input.slotId, 'slotId', 128);
  requireByteLength(
    input.rootKey,
    ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES,
    'Catalog root key must be 32 bytes'
  );
  const parameters = { ...(input.parameters ?? DEFAULT_ARGON2ID_PARAMETERS) };
  assertKdfParameters(parameters);
  const salt = input.salt ? new Uint8Array(input.salt) : secureRandomBytes(ARGON2_SALT_BYTES);
  const nonce = input.nonce ? new Uint8Array(input.nonce) : secureRandomBytes(AES_GCM_NONCE_BYTES);
  requireByteLength(salt, ARGON2_SALT_BYTES, 'Argon2id salt must be 16 bytes');
  requireByteLength(nonce, AES_GCM_NONCE_BYTES, 'Root-key wrap nonce must be 12 bytes');

  const kdf: PasswordKeySlot['kdf'] = {
    algorithm: 'argon2id',
    ...parameters,
    salt: encodeBase64Url(salt),
  };
  const aad = passwordKeySlotAad(sourceId, slotId, kdf);
  const kekBytes = await deriveValidatedArgon2id(
    { passphrase: input.passphrase, salt, parameters },
    deriveArgon2id
  );

  try {
    const kek = await importAesGcmKey(kekBytes, ['encrypt']);
    const ciphertext = await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: copyArrayBuffer(nonce),
        additionalData: copyArrayBuffer(aad),
        tagLength: 128,
      },
      kek,
      copyArrayBuffer(input.rootKey)
    );
    return {
      id: slotId,
      kind: 'password',
      kdf,
      wrap: {
        algorithm: 'A256GCM',
        nonce: encodeBase64Url(nonce),
        ciphertext: encodeBase64Url(new Uint8Array(ciphertext)),
      },
    };
  } finally {
    kekBytes.fill(0);
  }
}

export async function unwrapCatalogRootKey(
  input: { sourceId: string; passphrase: string; slot: PasswordKeySlot },
  deriveArgon2id: Argon2idDeriver
): Promise<Uint8Array> {
  const sourceId = requireSafeString(input.sourceId, 'sourceId', 256);
  const slot = validatePasswordKeySlot(input.slot, sourceId);
  const salt = decodeBase64Url(slot.kdf.salt);
  const nonce = decodeBase64Url(slot.wrap.nonce);
  const wrapped = decodeBase64Url(slot.wrap.ciphertext);
  const parameters = kdfParametersFromSlot(slot);
  const kekBytes = await deriveValidatedArgon2id(
    { passphrase: input.passphrase, salt, parameters },
    deriveArgon2id
  );

  try {
    const kek = await importAesGcmKey(kekBytes, ['decrypt']);
    const plaintext = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: copyArrayBuffer(nonce),
        additionalData: copyArrayBuffer(passwordKeySlotAad(sourceId, slot.id, slot.kdf)),
        tagLength: 128,
      },
      kek,
      copyArrayBuffer(wrapped)
    );
    const rootKey = new Uint8Array(plaintext);
    if (rootKey.byteLength !== ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES) {
      throw new EncryptedMarketplaceAuthenticationError();
    }
    return rootKey;
  } catch {
    throw new EncryptedMarketplaceAuthenticationError();
  } finally {
    kekBytes.fill(0);
  }
}

export async function deriveMarketplaceObjectKey(
  rootKey: MarketplaceRootKey,
  rootSalt: Uint8Array,
  identity: MarketplaceObjectIdentity,
  usages: AesKeyUsage[] = ['encrypt', 'decrypt']
): Promise<CryptoKey> {
  const material = await importMarketplaceRootKeyCapability(rootKey);
  requireByteLength(
    rootSalt,
    ENCRYPTED_MARKETPLACE_ROOT_SALT_BYTES,
    'Marketplace root salt must be 32 bytes'
  );
  const normalizedIdentity = validateObjectIdentity(identity);
  const info = domainSeparatedCanonicalBytes(OBJECT_KEY_DOMAIN, {
    format: ENCRYPTED_OBJECT_FORMAT,
    sourceId: normalizedIdentity.sourceId,
    objectId: normalizedIdentity.objectId,
    kind: normalizedIdentity.kind,
  });
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: copyArrayBuffer(rootSalt),
      info: copyArrayBuffer(info),
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    usages
  );
}

export async function encryptMarketplaceChunk(input: {
  plaintext: Uint8Array;
  key: CryptoKey;
  identity: MarketplaceObjectIdentity;
  noncePrefix: Uint8Array;
  totalPlaintextSize: number;
  chunkIndex: number;
}): Promise<Uint8Array> {
  const plaintextLength = streamedObjectChunkPlaintextLength(
    input.totalPlaintextSize,
    input.chunkIndex
  );
  if (!isUint8Array(input.plaintext) || input.plaintext.byteLength !== plaintextLength) {
    throw validationError(
      'invalid-object',
      `Object chunk ${input.chunkIndex} must contain exactly ${plaintextLength} plaintext bytes`
    );
  }
  return new Uint8Array(
    await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: copyArrayBuffer(marketplaceChunkNonce(input.noncePrefix, input.chunkIndex)),
        additionalData: copyArrayBuffer(
          marketplaceChunkAad(
            input.identity,
            input.totalPlaintextSize,
            input.chunkIndex,
            plaintextLength
          )
        ),
        tagLength: 128,
      },
      input.key,
      copyArrayBuffer(input.plaintext)
    )
  );
}

export async function decryptMarketplaceChunk(input: {
  ciphertext: Uint8Array;
  key: CryptoKey;
  identity: MarketplaceObjectIdentity;
  noncePrefix: Uint8Array;
  totalPlaintextSize: number;
  chunkIndex: number;
}): Promise<Uint8Array> {
  const plaintextLength = streamedObjectChunkPlaintextLength(
    input.totalPlaintextSize,
    input.chunkIndex
  );
  if (
    !isUint8Array(input.ciphertext) ||
    input.ciphertext.byteLength !== plaintextLength + AES_GCM_TAG_BYTES
  ) {
    throw new EncryptedMarketplaceAuthenticationError(
      `Encrypted marketplace chunk ${input.chunkIndex} has the wrong length`
    );
  }
  try {
    const plaintext = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: copyArrayBuffer(marketplaceChunkNonce(input.noncePrefix, input.chunkIndex)),
          additionalData: copyArrayBuffer(
            marketplaceChunkAad(
              input.identity,
              input.totalPlaintextSize,
              input.chunkIndex,
              plaintextLength
            )
          ),
          tagLength: 128,
        },
        input.key,
        copyArrayBuffer(input.ciphertext)
      )
    );
    if (plaintext.byteLength !== plaintextLength) throw new Error('Unexpected chunk length');
    return plaintext;
  } catch {
    throw new EncryptedMarketplaceAuthenticationError();
  }
}

export async function encryptMarketplaceObject(input: {
  plaintext: Uint8Array;
  rootKey: Uint8Array;
  rootSalt: Uint8Array;
  identity: MarketplaceObjectIdentity;
  noncePrefix?: Uint8Array;
}): Promise<EncryptedMarketplaceObject> {
  if (!isUint8Array(input.plaintext)) {
    throw validationError('invalid-object', 'Object plaintext must be bytes');
  }
  if (input.plaintext.byteLength > ENCRYPTED_MARKETPLACE_MAX_OBJECT_BYTES) {
    throw validationError('invalid-object', 'Object plaintext exceeds the supported limit');
  }
  const identity = validateObjectIdentity(input.identity);
  const noncePrefix = input.noncePrefix
    ? new Uint8Array(input.noncePrefix)
    : secureRandomBytes(ENCRYPTED_MARKETPLACE_NONCE_PREFIX_BYTES);
  requireByteLength(
    noncePrefix,
    ENCRYPTED_MARKETPLACE_NONCE_PREFIX_BYTES,
    'Object nonce prefix must be 8 bytes'
  );

  const key = await deriveMarketplaceObjectKey(input.rootKey, input.rootSalt, identity, [
    'encrypt',
  ]);
  const chunkCount = objectChunkCount(input.plaintext.byteLength);
  const encryptedChunks: Uint8Array[] = [];
  let ciphertextSize = 0;

  for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex += 1) {
    const start = chunkIndex * ENCRYPTED_MARKETPLACE_CHUNK_BYTES;
    const plaintextChunk = input.plaintext.subarray(
      start,
      Math.min(start + ENCRYPTED_MARKETPLACE_CHUNK_BYTES, input.plaintext.byteLength)
    );
    const ciphertext = await encryptMarketplaceChunk({
      plaintext: plaintextChunk,
      key,
      identity,
      noncePrefix,
      totalPlaintextSize: input.plaintext.byteLength,
      chunkIndex,
    });
    encryptedChunks.push(ciphertext);
    ciphertextSize += ciphertext.byteLength;
  }

  return {
    format: ENCRYPTED_OBJECT_FORMAT,
    plaintextSize: input.plaintext.byteLength,
    ciphertext: concatenateBytes(encryptedChunks, ciphertextSize),
    chunkSize: ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
    chunkCount,
    noncePrefix,
  };
}

export async function decryptMarketplaceObject(input: {
  ciphertext: Uint8Array;
  plaintextSize: number;
  rootKey: MarketplaceRootKey;
  rootSalt: Uint8Array;
  identity: MarketplaceObjectIdentity;
  noncePrefix: Uint8Array;
}): Promise<Uint8Array> {
  if (!isUint8Array(input.ciphertext)) {
    throw validationError('invalid-object', 'Object ciphertext must be bytes');
  }
  assertObjectPlaintextSize(input.plaintextSize);
  requireByteLength(
    input.noncePrefix,
    ENCRYPTED_MARKETPLACE_NONCE_PREFIX_BYTES,
    'Object nonce prefix must be 8 bytes'
  );
  const expectedCiphertextSize = encryptedObjectCiphertextSize(input.plaintextSize);
  if (input.ciphertext.byteLength !== expectedCiphertextSize) {
    throw new EncryptedMarketplaceAuthenticationError('Encrypted marketplace object is truncated');
  }

  const identity = validateObjectIdentity(input.identity);
  const key = await deriveMarketplaceObjectKey(input.rootKey, input.rootSalt, identity, [
    'decrypt',
  ]);
  const chunkCount = objectChunkCount(input.plaintextSize);
  const plaintext = new Uint8Array(input.plaintextSize);
  let ciphertextOffset = 0;
  let plaintextOffset = 0;

  try {
    for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex += 1) {
      const plaintextLength = objectChunkPlaintextLength(input.plaintextSize, chunkIndex);
      const ciphertextLength = plaintextLength + AES_GCM_TAG_BYTES;
      const ciphertextChunk = input.ciphertext.subarray(
        ciphertextOffset,
        ciphertextOffset + ciphertextLength
      );
      const decrypted = await decryptMarketplaceChunk({
        ciphertext: ciphertextChunk,
        key,
        identity,
        noncePrefix: input.noncePrefix,
        totalPlaintextSize: input.plaintextSize,
        chunkIndex,
      });
      plaintext.set(decrypted, plaintextOffset);
      ciphertextOffset += ciphertextLength;
      plaintextOffset += plaintextLength;
    }
    return plaintext;
  } catch {
    plaintext.fill(0);
    throw new EncryptedMarketplaceAuthenticationError();
  }
}

export function encryptedObjectCiphertextSize(plaintextSize: number): number {
  assertObjectPlaintextSize(plaintextSize);
  return plaintextSize + objectChunkCount(plaintextSize) * AES_GCM_TAG_BYTES;
}

export function objectChunkCount(plaintextSize: number): number {
  assertObjectPlaintextSize(plaintextSize);
  return Math.max(1, Math.ceil(plaintextSize / ENCRYPTED_MARKETPLACE_CHUNK_BYTES));
}

/** Chunk count for disk/stream-backed media without the legacy whole-object ceiling. */
export function streamedObjectChunkCount(plaintextSize: number): number {
  assertStreamedObjectPlaintextSize(plaintextSize);
  return Math.max(1, Math.ceil(plaintextSize / ENCRYPTED_MARKETPLACE_CHUNK_BYTES));
}

export function streamedObjectChunkPlaintextLength(
  totalPlaintextSize: number,
  chunkIndex: number
): number {
  const count = streamedObjectChunkCount(totalPlaintextSize);
  if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= count) {
    throw validationError('invalid-object', 'Chunk index is outside the streamed object');
  }
  if (totalPlaintextSize === 0) return 0;
  return Math.min(
    ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
    totalPlaintextSize - chunkIndex * ENCRYPTED_MARKETPLACE_CHUNK_BYTES
  );
}

export function streamedObjectCiphertextSize(plaintextSize: number): number {
  assertStreamedObjectPlaintextSize(plaintextSize);
  return plaintextSize + streamedObjectChunkCount(plaintextSize) * AES_GCM_TAG_BYTES;
}

export function marketplaceChunkNonce(noncePrefix: Uint8Array, chunkIndex: number): Uint8Array {
  requireByteLength(
    noncePrefix,
    ENCRYPTED_MARKETPLACE_NONCE_PREFIX_BYTES,
    'Object nonce prefix must be 8 bytes'
  );
  if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0 || chunkIndex > 0xffffffff) {
    throw validationError('invalid-object', 'Chunk index is outside the supported range');
  }
  const nonce = new Uint8Array(AES_GCM_NONCE_BYTES);
  nonce.set(noncePrefix, 0);
  new DataView(nonce.buffer).setUint32(ENCRYPTED_MARKETPLACE_NONCE_PREFIX_BYTES, chunkIndex, false);
  return nonce;
}

export function marketplaceChunkAad(
  identity: MarketplaceObjectIdentity,
  totalPlaintextSize: number,
  chunkIndex: number,
  chunkPlaintextLength: number
): Uint8Array {
  const normalizedIdentity = validateObjectIdentity(identity);
  assertStreamedObjectPlaintextSize(totalPlaintextSize);
  if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0) {
    throw validationError('invalid-object', 'Chunk index is invalid');
  }
  if (
    !Number.isSafeInteger(chunkPlaintextLength) ||
    chunkPlaintextLength < 0 ||
    chunkPlaintextLength > ENCRYPTED_MARKETPLACE_CHUNK_BYTES
  ) {
    throw validationError('invalid-object', 'Chunk plaintext length is invalid');
  }
  return domainSeparatedCanonicalBytes(OBJECT_CHUNK_DOMAIN, {
    format: ENCRYPTED_OBJECT_FORMAT,
    sourceId: normalizedIdentity.sourceId,
    objectId: normalizedIdentity.objectId,
    kind: normalizedIdentity.kind,
    totalPlaintextSize,
    chunkIndex,
    chunkPlaintextLength,
  });
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodeBase64Url(value: string): Uint8Array {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]*$/.test(value)) {
    throw validationError('invalid-bootstrap', 'Invalid base64url value');
  }
  const padding = (4 - (value.length % 4)) % 4;
  try {
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padding));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    if (encodeBase64Url(bytes) !== value) {
      throw new Error('Non-canonical base64url');
    }
    return bytes;
  } catch {
    throw validationError('invalid-bootstrap', 'Invalid base64url value');
  }
}

/** SHA-256 over the exact encrypted bytes served by a static publisher. */
export async function sha256BytesHex(bytes: Uint8Array): Promise<string> {
  if (!isUint8Array(bytes)) {
    throw validationError('invalid-object', 'Ciphertext hash input must be bytes');
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', copyArrayBuffer(bytes)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function validatePasswordKeySlot(value: unknown, sourceId: string): PasswordKeySlot {
  const slot = requireRecord(value, 'key slot');
  const id = requireSafeString(slot.id, 'key slot id', 128);
  if (slot.kind !== 'password') {
    throw validationError('invalid-key-slot', 'Unsupported key slot kind');
  }

  const rawKdf = requireRecord(slot.kdf, 'key slot KDF');
  if (rawKdf.algorithm !== 'argon2id') {
    throw validationError('invalid-kdf', 'Unsupported password KDF');
  }
  const parameters: Argon2idParameters = {
    version: rawKdf.version as typeof ARGON2_VERSION_13,
    memoryKiB: rawKdf.memoryKiB as number,
    iterations: rawKdf.iterations as number,
    parallelism: rawKdf.parallelism as number,
    hashLength: rawKdf.hashLength as typeof ARGON2_OUTPUT_BYTES,
  };
  assertKdfParameters(parameters);
  const salt = requireBase64UrlBytes(rawKdf.salt, ARGON2_SALT_BYTES, 'Argon2id salt');
  const kdf: PasswordKeySlot['kdf'] = {
    algorithm: 'argon2id',
    ...parameters,
    salt: encodeBase64Url(salt),
  };

  const rawWrap = requireRecord(slot.wrap, 'root-key wrap');
  if (rawWrap.algorithm !== 'A256GCM') {
    throw validationError('invalid-key-slot', 'Unsupported root-key wrap algorithm');
  }
  const nonce = requireBase64UrlBytes(rawWrap.nonce, AES_GCM_NONCE_BYTES, 'Root-key wrap nonce');
  const ciphertext = requireBase64UrlBytes(
    rawWrap.ciphertext,
    ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES + AES_GCM_TAG_BYTES,
    'Wrapped root key'
  );

  const validated: PasswordKeySlot = {
    id,
    kind: 'password',
    kdf,
    wrap: {
      algorithm: 'A256GCM',
      nonce: encodeBase64Url(nonce),
      ciphertext: encodeBase64Url(ciphertext),
    },
  };
  passwordKeySlotAad(sourceId, id, kdf);
  return validated;
}

export function validateEncryptedMarketplaceObjectDescriptor(
  value: unknown,
  requiredKind?: string
): EncryptedMarketplaceObjectDescriptor {
  const descriptor = requireRecord(value, 'object descriptor');
  const objectId = requireSafeString(descriptor.objectId, 'objectId', 256);
  const kind = requireSafeString(descriptor.kind, 'object kind', 64);
  if (requiredKind && kind !== requiredKind) {
    throw validationError('invalid-object', `Object kind must be ${requiredKind}`);
  }
  const url = requireObjectUrl(descriptor.url);
  const plaintextSize = requireSafeInteger(
    descriptor.plaintextSize,
    0,
    ENCRYPTED_MARKETPLACE_MAX_OBJECT_BYTES
  );
  const ciphertextSize = requireSafeInteger(
    descriptor.ciphertextSize,
    AES_GCM_TAG_BYTES,
    ENCRYPTED_MARKETPLACE_MAX_OBJECT_BYTES + 1024 * AES_GCM_TAG_BYTES
  );
  if (ciphertextSize !== encryptedObjectCiphertextSize(plaintextSize)) {
    throw validationError('invalid-object', 'Object ciphertext size does not match chunk framing');
  }
  if (descriptor.chunkSize !== ENCRYPTED_MARKETPLACE_CHUNK_BYTES) {
    throw validationError('invalid-object', 'Unsupported object chunk size');
  }
  const chunkCount = requireSafeInteger(descriptor.chunkCount, 1, 0xffffffff);
  if (chunkCount !== objectChunkCount(plaintextSize)) {
    throw validationError('invalid-object', 'Object chunk count does not match plaintext size');
  }
  const noncePrefix = requireBase64UrlBytes(
    descriptor.noncePrefix,
    ENCRYPTED_MARKETPLACE_NONCE_PREFIX_BYTES,
    'Object nonce prefix'
  );
  if (
    typeof descriptor.ciphertextSha256 !== 'string' ||
    !/^[0-9a-fA-F]{64}$/.test(descriptor.ciphertextSha256)
  ) {
    throw validationError('invalid-object', 'Object ciphertext hash must be SHA-256 hex');
  }

  return {
    objectId,
    kind,
    url,
    plaintextSize,
    ciphertextSize,
    ciphertextSha256: descriptor.ciphertextSha256.toLowerCase(),
    chunkSize: ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
    chunkCount,
    noncePrefix: encodeBase64Url(noncePrefix),
  };
}

function validateBootstrapSignature(value: unknown): EncryptedMarketplaceSignature {
  const signature = requireRecord(value, 'signature');
  if (signature.algorithm !== 'Ed25519') {
    throw validationError('invalid-bootstrap', 'Unsupported bootstrap signature algorithm');
  }
  if (typeof signature.value !== 'string' || !/^[0-9a-fA-F]{128}$/.test(signature.value)) {
    throw validationError('invalid-bootstrap', 'Ed25519 signature must be 64-byte hex');
  }
  const keyId =
    signature.keyId === undefined
      ? undefined
      : requireSafeString(signature.keyId, 'signature keyId', 256);
  return {
    algorithm: 'Ed25519',
    value: signature.value.toLowerCase(),
    ...(keyId ? { keyId } : {}),
  };
}

function validateObjectIdentity(identity: MarketplaceObjectIdentity): MarketplaceObjectIdentity {
  if (!identity || typeof identity !== 'object') {
    throw validationError('invalid-object', 'Object identity is required');
  }
  return {
    sourceId: requireSafeString(identity.sourceId, 'sourceId', 256),
    objectId: requireSafeString(identity.objectId, 'objectId', 256),
    kind: requireSafeString(identity.kind, 'object kind', 64),
  };
}

function passwordKeySlotAad(
  sourceId: string,
  slotId: string,
  kdf: PasswordKeySlot['kdf']
): Uint8Array {
  return domainSeparatedCanonicalBytes(KEY_SLOT_WRAP_DOMAIN, {
    format: ENCRYPTED_MARKETPLACE_FORMAT,
    sourceId,
    slotId,
    kind: 'password',
    kdf,
  });
}

function kdfParametersFromSlot(slot: PasswordKeySlot): Argon2idParameters {
  return {
    version: slot.kdf.version,
    memoryKiB: slot.kdf.memoryKiB,
    iterations: slot.kdf.iterations,
    parallelism: slot.kdf.parallelism,
    hashLength: slot.kdf.hashLength,
  };
}

async function deriveValidatedArgon2id(
  input: Parameters<Argon2idDeriver>[0],
  deriveArgon2id: Argon2idDeriver
): Promise<Uint8Array> {
  assertMarketplaceArgon2idInput(input);
  const derived = await deriveArgon2id(input);
  requireByteLength(derived, ARGON2_OUTPUT_BYTES, 'Argon2id must return a 32-byte key');
  return new Uint8Array(derived);
}

function assertKdfParameters(parameters: Argon2idParameters): void {
  try {
    assertMarketplaceArgon2idParameters(parameters);
  } catch (error) {
    throw validationError(
      'invalid-kdf',
      error instanceof Error ? error.message : 'Invalid Argon2id parameters'
    );
  }
}

function objectChunkPlaintextLength(totalPlaintextSize: number, chunkIndex: number): number {
  if (totalPlaintextSize === 0) return 0;
  return Math.min(
    ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
    totalPlaintextSize - chunkIndex * ENCRYPTED_MARKETPLACE_CHUNK_BYTES
  );
}

function assertObjectPlaintextSize(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > ENCRYPTED_MARKETPLACE_MAX_OBJECT_BYTES) {
    throw validationError('invalid-object', 'Object plaintext size is outside the supported range');
  }
}

function assertStreamedObjectPlaintextSize(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > ENCRYPTED_MARKETPLACE_MAX_STREAM_BYTES) {
    throw validationError(
      'invalid-object',
      'Streamed object plaintext size is outside the supported range'
    );
  }
}

function requireSafeInteger(value: unknown, minimum: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) {
    throw validationError('invalid-object', 'Numeric object field is outside the supported range');
  }
  return value as number;
}

function requireRecord(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw validationError('invalid-bootstrap', `${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

function requireSafeString(value: unknown, name: string, maximumLength: number): string {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > maximumLength ||
    hasControlCharacters(value)
  ) {
    throw validationError('invalid-bootstrap', `${name} is invalid`);
  }
  return value;
}

function requireObjectUrl(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > ENCRYPTED_MARKETPLACE_MAX_URL_LENGTH ||
    hasControlCharacters(value) ||
    value.startsWith('//')
  ) {
    throw validationError('invalid-object', 'Object URL is invalid');
  }
  try {
    const parsed = new URL(value, 'https://encrypted-marketplace.invalid/');
    if (
      (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
      parsed.username ||
      parsed.password ||
      parsed.hash
    ) {
      throw new Error('Unsupported URL');
    }
  } catch {
    throw validationError('invalid-object', 'Object URL is invalid');
  }
  return value;
}

function requireBase64UrlBytes(value: unknown, expectedLength: number, name: string): Uint8Array {
  if (typeof value !== 'string') {
    throw validationError('invalid-bootstrap', `${name} must be base64url`);
  }
  const decoded = decodeBase64Url(value);
  if (decoded.byteLength !== expectedLength) {
    throw validationError('invalid-bootstrap', `${name} has an invalid byte length`);
  }
  return decoded;
}

function requireByteLength(
  value: unknown,
  expectedLength: number,
  message: string
): asserts value is Uint8Array {
  if (!isUint8Array(value) || value.byteLength !== expectedLength) {
    throw validationError('invalid-object', message);
  }
}

function domainSeparatedCanonicalBytes(domain: Uint8Array, value: unknown): Uint8Array {
  return concatenateBytes([domain, textEncoder.encode(canonicalJson(value))]);
}

function isUint8Array(value: unknown): value is Uint8Array {
  return Object.prototype.toString.call(value) === '[object Uint8Array]';
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function copyArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return new Uint8Array(bytes).buffer;
}

function secureRandomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

function concatenateBytes(parts: Uint8Array[], knownLength?: number): Uint8Array {
  const totalLength = knownLength ?? parts.reduce((total, part) => total + part.byteLength, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

export async function importMarketplaceRootKeyCapability(
  rootKey: MarketplaceRootKey
): Promise<CryptoKey> {
  if (isCryptoKey(rootKey)) {
    if (
      rootKey.type !== 'secret' ||
      rootKey.extractable ||
      rootKey.algorithm.name !== 'HKDF' ||
      !rootKey.usages.includes('deriveKey')
    ) {
      throw validationError('invalid-object', 'Catalog root-key capability is invalid');
    }
    return rootKey;
  }
  requireByteLength(
    rootKey,
    ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES,
    'Catalog root key must be 32 bytes'
  );
  return crypto.subtle.importKey('raw', copyArrayBuffer(rootKey), 'HKDF', false, ['deriveKey']);
}

async function importAesGcmKey(bytes: Uint8Array, usages: AesKeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', copyArrayBuffer(bytes), { name: 'AES-GCM' }, false, usages);
}

function isCryptoKey(value: unknown): value is CryptoKey {
  return Object.prototype.toString.call(value) === '[object CryptoKey]';
}

function validationError(
  code: EncryptedMarketplaceValidationCode,
  message: string
): EncryptedMarketplaceValidationError {
  return new EncryptedMarketplaceValidationError(code, message);
}
