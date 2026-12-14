/**
 * Zero-infra publisher identity — the SIGN half that pairs with the marketplace's
 * shipped VERIFY half (see resolveContent() in marketplace.ts).
 *
 * This module is a CAPABILITY, not a policy. It is deliberately OFF by default:
 *   - nothing here runs on import or on first launch;
 *   - no identity is generated until a caller explicitly asks
 *     (getOrCreateIdentity / generateIdentity);
 *   - nothing here is wired into export or the default flow.
 * The owner OWNS the identity-default decisions (auto-generate on first launch?
 * sign exports by default?). This file only exposes callable functions.
 *
 * ── Zero-infra key-custody tradeoff (honest) ────────────────────────────────
 * The keypair lives in localStorage on ONE browser profile, like an SSH private
 * key on one machine. That is the whole point (no server, no account, no DB),
 * and it has a real cost:
 *   - Losing the profile (cleared storage, dead disk, new device) = identity
 *     DEATH. There is no recovery, because there is nothing server-side to
 *     recover from.
 *   - Backup, multi-device sync and recovery are UNSOLVED here ON PURPOSE.
 *     Whether "loss = death" is acceptable-by-design (SSH-key posture) or needs
 *     a recovery story (seed phrase, exported key file, delegated re-issuance)
 *     is an OPEN OWNER DECISION. This module does not decide it and must not be
 *     read as having decided it.
 *
 * Curve: Ed25519 via @noble/ed25519 (already a dependency; the same primitive
 * the verify half uses), so a signature this module produces verifies with
 * marketplace's ed25519Verify over the exact same bytes.
 */
import {
  getPublicKeyAsync,
  signAsync,
  verifyAsync,
  utils as edUtils,
  etc as edEtc,
} from '@noble/ed25519';
import { safeSetItem } from '@/lib/safeStorage';

/** localStorage key for the persisted keypair. Dedicated, single-purpose. */
const IDENTITY_KEY = 'cynario_identity';
/** Same-origin Web Locks name for first-use identity creation. */
const IDENTITY_CREATION_LOCK = 'cynario-publisher-identity-creation';

/** Serializes creation attempts made by callers in this JavaScript document. */
let identityCreationTail: Promise<void> = Promise.resolve();

/**
 * A loaded publisher identity.
 *  - `privateKey` is the 32-byte Ed25519 secret (kept as bytes in memory, never
 *    logged). It is what signBytes() needs.
 *  - `publicKey` is the 32-byte Ed25519 public key as lowercase hex — the value
 *    a source pins / a downloader verifies against.
 *  - `created` is an ISO 8601 stamp for display only.
 */
export interface Identity {
  privateKey: Uint8Array;
  publicKey: string;
  created: string;
}

/** Shape persisted to localStorage (bytes stored as hex; never the raw object). */
interface StoredIdentity {
  privateKeyHex: string;
  publicKeyHex: string;
  created: string;
}

const ED25519_PRIVATE_KEY_BYTES = 32;
const ED25519_PUBLIC_KEY_BYTES = 32;
const ED25519_SIGNATURE_BYTES = 64;
const CANONICAL_PUBLIC_KEY_PATTERN = /^[0-9a-f]{64}$/;
const CANONICAL_PRIVATE_KEY_PATTERN = /^[0-9a-f]{64}$/;

type StoredIdentityRead =
  | { state: 'absent' }
  | { state: 'unavailable' | 'invalid' }
  | { state: 'valid'; identity: Identity };

function isUint8Array(value: unknown): value is Uint8Array {
  return Object.prototype.toString.call(value) === '[object Uint8Array]';
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  let difference = 0;
  for (let index = 0; index < left.byteLength; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

function readStoredIdentity(): StoredIdentityRead {
  if (typeof localStorage === 'undefined') return { state: 'absent' };
  let raw: string | null;
  try {
    raw = localStorage.getItem(IDENTITY_KEY);
  } catch {
    return { state: 'unavailable' };
  }
  if (raw === null) return { state: 'absent' };

  try {
    const parsed = JSON.parse(raw) as Partial<StoredIdentity> | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.privateKeyHex !== 'string' ||
      typeof parsed.publicKeyHex !== 'string' ||
      !CANONICAL_PRIVATE_KEY_PATTERN.test(parsed.privateKeyHex) ||
      !CANONICAL_PUBLIC_KEY_PATTERN.test(parsed.publicKeyHex) ||
      (parsed.created !== undefined && typeof parsed.created !== 'string')
    ) {
      return { state: 'invalid' };
    }
    const privateKey = edEtc.hexToBytes(parsed.privateKeyHex);
    if (privateKey.byteLength !== ED25519_PRIVATE_KEY_BYTES) return { state: 'invalid' };
    return {
      state: 'valid',
      identity: {
        privateKey,
        publicKey: parsed.publicKeyHex,
        created: parsed.created ?? '',
      },
    };
  } catch {
    return { state: 'invalid' };
  }
}

/**
 * Mint a FRESH keypair. Does NOT persist — the caller decides whether to save
 * (getOrCreateIdentity persists; a caller wanting an ephemeral key uses this).
 */
export async function generateIdentity(): Promise<Identity> {
  // noble v3: randomSecretKey() replaces the older utils.randomPrivateKey().
  const privateKey = edUtils.randomSecretKey();
  const publicKey = edEtc.bytesToHex(await getPublicKeyAsync(privateKey));
  return { privateKey, publicKey, created: new Date().toISOString() };
}

/**
 * Load the persisted identity from localStorage, or null if none exists / the
 * environment has no storage / the record is unusable. Never throws, never
 * writes — a pure read. Fail-closed: a malformed record returns null rather
 * than a half-built identity.
 */
export function loadIdentity(): Identity | null {
  const stored = readStoredIdentity();
  return stored.state === 'valid' ? stored.identity : null;
}

function serializeIdentityCreation<T>(operation: () => Promise<T>): Promise<T> {
  const result = identityCreationTail.then(operation, operation);
  identityCreationTail = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

async function withCrossContextIdentityLock<T>(operation: () => Promise<T>): Promise<T> {
  if (typeof navigator === 'undefined' || !navigator.locks) return operation();
  return navigator.locks.request(IDENTITY_CREATION_LOCK, { mode: 'exclusive' }, operation);
}

async function createOrLoadIdentityExclusively(): Promise<Identity> {
  const stored = readStoredIdentity();
  if (stored.state === 'unavailable') {
    throw new Error('Publisher identity storage could not be read safely.');
  }
  if (stored.state === 'invalid') {
    throw new Error('The stored publisher identity is malformed; refusing to replace it.');
  }
  if (stored.state === 'valid') {
    await validatePublisherIdentity(stored.identity);
    return stored.identity;
  }

  const fresh = await generateIdentity();
  await validatePublisherIdentity(fresh);
  const record: StoredIdentity = {
    privateKeyHex: edEtc.bytesToHex(fresh.privateKey),
    publicKeyHex: fresh.publicKey,
    created: fresh.created,
  };
  if (!safeSetItem(IDENTITY_KEY, JSON.stringify(record))) {
    throw new Error('Publisher identity could not be persisted safely.');
  }

  const committed = readStoredIdentity();
  if (committed.state === 'valid') {
    await validatePublisherIdentity(committed.identity);
    return committed.identity;
  }
  if (committed.state === 'unavailable') {
    throw new Error('Publisher identity storage could not be reread safely after persistence.');
  }
  if (committed.state === 'absent') {
    throw new Error('Publisher identity was not durably stored.');
  }
  throw new Error('The stored publisher identity is malformed after persistence.');
}

/**
 * Load the existing identity, or mint + persist a new one if none exists.
 *
 * CALLED ON DEMAND ONLY — never on module import or first launch. A caller
 * invoking this is the explicit act that brings an identity into being; that is
 * the seam where the owner's "auto-generate?" policy decision plugs in (a UI
 * that never calls this = no identity ever created).
 *
 * Creation is serialized in this document and, where the browser supports the
 * Web Locks API, across same-origin tabs and frames. Browsers without Web Locks
 * cannot guarantee a single winner across simultaneous first use in separate
 * documents; they still serialize deterministically within this document. A
 * failed or unverifiable persistence attempt always rejects rather than
 * returning a key that loadIdentity() cannot immediately read back.
 */
export function getOrCreateIdentity(): Promise<Identity> {
  return serializeIdentityCreation(() =>
    withCrossContextIdentityLock(createOrLoadIdentityExclusively)
  );
}

/**
 * Delete the persisted identity. Destructive and irreversible (no recovery,
 * per the custody tradeoff above) — exposed so an owner-built "reset identity"
 * affordance has a clean call, not so anything calls it implicitly.
 */
export function clearIdentity(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(IDENTITY_KEY);
  } catch {
    /* nothing to surface — a failed delete leaves the old key in place */
  }
}

/**
 * Validate the complete publisher capability before it crosses a signing
 * boundary. Public keys use one canonical lowercase-hex spelling so callers
 * cannot accidentally compare normalized strings instead of key bytes.
 */
export async function validatePublisherIdentity(
  identity: Identity,
  expectedPublicKey?: string
): Promise<void> {
  if (!identity || typeof identity !== 'object') {
    throw new Error('A publisher signing identity is required.');
  }
  if (
    !isUint8Array(identity.privateKey) ||
    identity.privateKey.byteLength !== ED25519_PRIVATE_KEY_BYTES
  ) {
    throw new Error('Publisher Ed25519 private key must contain exactly 32 bytes.');
  }
  if (
    typeof identity.publicKey !== 'string' ||
    !CANONICAL_PUBLIC_KEY_PATTERN.test(identity.publicKey)
  ) {
    throw new Error('Publisher Ed25519 public key must be canonical lowercase 32-byte hex.');
  }
  if (
    expectedPublicKey !== undefined &&
    (typeof expectedPublicKey !== 'string' || !CANONICAL_PUBLIC_KEY_PATTERN.test(expectedPublicKey))
  ) {
    throw new Error('Expected publisher key must be canonical lowercase 32-byte hex.');
  }

  let derivedPublicKey: Uint8Array;
  try {
    derivedPublicKey = await getPublicKeyAsync(identity.privateKey);
  } catch {
    throw new Error('Publisher Ed25519 private key could not derive a public key.');
  }
  const declaredPublicKey = edEtc.hexToBytes(identity.publicKey);
  if (
    derivedPublicKey.byteLength !== ED25519_PUBLIC_KEY_BYTES ||
    declaredPublicKey.byteLength !== ED25519_PUBLIC_KEY_BYTES ||
    !equalBytes(derivedPublicKey, declaredPublicKey)
  ) {
    throw new Error('Publisher Ed25519 private and public keys do not match.');
  }
  if (expectedPublicKey !== undefined) {
    const expectedPublicKeyBytes = edEtc.hexToBytes(expectedPublicKey);
    if (!equalBytes(derivedPublicKey, expectedPublicKeyBytes)) {
      throw new Error('Publisher identity does not match the independently expected key.');
    }
  }
}

/**
 * Sign with a coherent Identity and verify the generated signature before it is
 * allowed to reach a publisher sink. The signature bytes are identical to
 * signBytes() for the same input and private key.
 */
export async function signBytesWithIdentity(
  bytes: string | Uint8Array,
  identity: Identity,
  expectedPublicKey?: string
): Promise<string> {
  await validatePublisherIdentity(identity, expectedPublicKey);
  const msg = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  const signature = await signAsync(msg, identity.privateKey);
  let verified = false;
  try {
    verified =
      isUint8Array(signature) &&
      signature.byteLength === ED25519_SIGNATURE_BYTES &&
      (await verifyAsync(signature, msg, edEtc.hexToBytes(identity.publicKey)));
  } catch {
    verified = false;
  }
  if (!verified) throw new Error('Publisher signature failed self-verification.');
  return edEtc.bytesToHex(signature);
}

/**
 * The low-level SIGN half. Produce an Ed25519 signature (lowercase hex) over
 * `bytes`, pairing exactly with marketplace's ed25519Verify(sig, msg, pubKey).
 * Publisher boundaries should use signBytesWithIdentity(); this raw-key
 * primitive remains available for cryptographic tests and lower-level callers.
 */
export async function signBytes(
  bytes: string | Uint8Array,
  privateKey: Uint8Array
): Promise<string> {
  const msg = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  return edEtc.bytesToHex(await signAsync(msg, privateKey));
}

/** Verify an Ed25519 signature over exact bytes. Bad input fails closed. */
export async function verifyBytes(
  bytes: string | Uint8Array,
  signatureHex: string,
  publicKeyHex: string
): Promise<boolean> {
  try {
    const msg = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
    const signature = edEtc.hexToBytes(signatureHex.trim());
    const publicKey = edEtc.hexToBytes(publicKeyHex.trim());
    if (signature.byteLength !== 64 || publicKey.byteLength !== 32) return false;
    return await verifyAsync(signature, msg, publicKey);
  } catch {
    return false;
  }
}
