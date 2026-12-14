import { verifyAsync as ed25519Verify, etc as edEtc } from '@noble/ed25519';
import type { ImportInspection } from './storage';
import { inspectImport } from './storage';
import type { MarketplaceSource } from './marketplace';
import type { DeployIntegrityPolicy } from './deployConfig';
import { readBoundedResponseText } from './http/readBoundedResponse';
import { readBoundedBinaryResponse } from './http/readBoundedBinaryResponse';
import {
  ENCRYPTED_MARKETPLACE_MAX_BOOTSTRAP_BYTES,
  ENCRYPTED_MARKETPLACE_MAX_URL_LENGTH,
  EncryptedMarketplaceAuthenticationError,
  canonicalEncryptedMarketplaceBootstrapBytes,
  decodeBase64Url,
  decryptMarketplaceObject,
  importMarketplaceRootKeyCapability,
  parseEncryptedMarketplaceBootstrap,
  sha256BytesHex,
  unwrapCatalogRootKey,
  validateEncryptedMarketplaceObjectDescriptor,
  type EncryptedMarketplaceBootstrap,
  type EncryptedMarketplaceObjectDescriptor,
} from './encryptedMarketplace';
import {
  createMarketplaceCryptoWorkerDeriver,
  type MarketplaceCryptoWorkerLike,
} from './encryptedMarketplaceArgon2';
import {
  parseEncryptedMarketplaceCatalog,
  type EncryptedMarketplaceCatalog,
  type EncryptedMarketplaceCatalogEntry,
  type SourceQualifiedEncryptedObjectDescriptor,
} from './encryptedMarketplacePublish';
import {
  ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT,
  parseEncryptedMarketplaceCatalogV2,
  type EncryptedMarketplaceCatalogV2,
  type EncryptedMarketplaceCatalogV2AssetObject,
  type EncryptedMarketplaceCatalogV2Entry,
  type EncryptedMarketplaceCatalogV2ScenarioObject,
} from './encryptedMarketplaceCatalogV2';
import {
  ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT,
  isEncryptedMarketplaceMediaCatalog,
  parseEncryptedMarketplaceCatalogV3,
  type EncryptedMarketplaceCatalogV3,
  type EncryptedMarketplaceCatalogV3Cover,
  type EncryptedMarketplaceCatalogV3Entry,
} from './encryptedMarketplaceCatalogV3';
import {
  deleteRememberedCampaignUnlockIfTokenMatches,
  rememberCampaignUnlock,
  restoreRememberedCampaignUnlock,
} from './encryptedMarketplaceRemember';
import {
  fetchProtectedSourceLifecycle,
  type SourceLifecycleObservation,
} from './sourceLifecycleObservation';

const FETCH_TIMEOUT_MS = 30_000;
const BOOTSTRAP_MAX_CHARS = ENCRYPTED_MARKETPLACE_MAX_BOOTSTRAP_BYTES;
const textDecoder = new TextDecoder('utf-8', { fatal: true });

export type CampaignProvenanceStatus =
  | 'verified-pinned-signature'
  | 'unverified-signature'
  | 'unsigned';

export interface CampaignProvenance {
  status: CampaignProvenanceStatus;
  keyId?: string;
  /** Independently pinned Ed25519 key, present only after successful verification. */
  publicKey?: string;
  /** SHA-256 fingerprint of the verified pinned public key. */
  fingerprint?: string;
}

export interface CampaignTrustAnchor {
  publicKey?: string;
  integrityPolicy?: DeployIntegrityPolicy;
}

export interface PreparedEncryptedCampaign {
  sourceUrl: string;
  sourceHost: string;
  origin: string;
  bootstrap: EncryptedMarketplaceBootstrap;
  catalogDescriptor: EncryptedMarketplaceObjectDescriptor & { kind: 'catalog' };
  provenance: CampaignProvenance;
  /** Current source-open result only; transport failures deliberately leave it absent. */
  lifecycleObservation?: SourceLifecycleObservation;
}

export type EncryptedCampaignCatalog =
  | EncryptedMarketplaceCatalog
  | EncryptedMarketplaceCatalogV2
  | EncryptedMarketplaceCatalogV3;
export type EncryptedCampaignCatalogEntry =
  | EncryptedMarketplaceCatalogEntry
  | EncryptedMarketplaceCatalogV2Entry
  | EncryptedMarketplaceCatalogV3Entry;

export interface EncryptedCampaignSession {
  prepared: PreparedEncryptedCampaign;
  catalog: EncryptedCampaignCatalog;
  /** Non-extractable HKDF capability; no raw root key is retained. */
  rootKey: CryptoKey;
  remembered: boolean;
  restored: boolean;
}

export interface PrepareEncryptedCampaignOptions extends CampaignTrustAnchor {
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
  /** Opt in only from an existing source-open surface. */
  observeLifecycle?: boolean;
}

export interface UnlockEncryptedCampaignOptions {
  remember?: boolean;
  createWorker?: () => MarketplaceCryptoWorkerLike;
  workerTimeoutMs?: number;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}

export interface RestoreEncryptedCampaignOptions {
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}

export interface OpenEncryptedCampaignOptions
  extends PrepareEncryptedCampaignOptions, UnlockEncryptedCampaignOptions {}

export type EncryptedCampaignConsumerErrorCode =
  | 'invalid-source-url'
  | 'source-fetch-failed'
  | 'redirect-origin-mismatch'
  | 'signature-required'
  | 'signature-invalid'
  | 'object-url-invalid'
  | 'object-fetch-failed'
  | 'object-hash-mismatch'
  | 'catalog-mismatch'
  | 'scenario-mismatch';

export class EncryptedCampaignConsumerError extends Error {
  constructor(
    readonly code: EncryptedCampaignConsumerErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'EncryptedCampaignConsumerError';
  }
}

/** Strictly normalize the credential-free public bootstrap URL accepted by /campaign. */
export function normalizeEncryptedCampaignSourceUrl(raw: string): string {
  if (
    typeof raw !== 'string' ||
    raw.length < 1 ||
    raw.length > ENCRYPTED_MARKETPLACE_MAX_URL_LENGTH
  ) {
    throw consumerError('invalid-source-url', 'Campaign source URL is invalid.');
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw consumerError('invalid-source-url', 'Campaign source URL is invalid.');
  }
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw consumerError('invalid-source-url', 'Campaign source URL is invalid.');
  }
  if (url.protocol !== 'https:' && !isLoopbackHost(url.hostname)) {
    throw consumerError(
      'invalid-source-url',
      'Campaign sources require HTTPS outside localhost development.'
    );
  }
  return url.href;
}

/** Find only independently stored source pins; bootstrap-carried data is never considered. */
export function findEncryptedCampaignTrustAnchor(
  sourceUrl: string,
  sources: MarketplaceSource[]
): CampaignTrustAnchor {
  const normalized = normalizeEncryptedCampaignSourceUrl(sourceUrl);
  const matches = sources.filter((source) => {
    if (!source.url) return false;
    try {
      return normalizeEncryptedCampaignSourceUrl(source.url) === normalized;
    } catch {
      return false;
    }
  });
  const keys = new Set(
    matches.map((source) => source.publicKey).filter((key): key is string => !!key)
  );
  if (keys.size > 1) {
    return { integrityPolicy: 'signature-required' };
  }
  const integrityPolicy = strongestIntegrityPolicy(matches.map((source) => source.integrityPolicy));
  return {
    ...(keys.size === 1 ? { publicKey: [...keys][0] } : {}),
    ...(integrityPolicy ? { integrityPolicy } : {}),
  };
}

/** Fetch, bound, validate, resolve, and authenticate the public bootstrap before password work. */
export async function prepareEncryptedCampaign(
  rawSourceUrl: string,
  options: PrepareEncryptedCampaignOptions = {}
): Promise<PreparedEncryptedCampaign> {
  const sourceUrl = normalizeEncryptedCampaignSourceUrl(rawSourceUrl);
  const source = new URL(sourceUrl);
  const lease = await fetchCampaignResponse(
    sourceUrl,
    'source-fetch-failed',
    options.fetchFn,
    options.signal
  );
  try {
    assertSuccessfulResponse(lease.response, 'source-fetch-failed');
    assertPinnedResponseOrigin(lease.response, source.origin, sourceUrl);
    const text = await readBoundedResponseText(lease.response, {
      maxBytes: ENCRYPTED_MARKETPLACE_MAX_BOOTSTRAP_BYTES,
      maxChars: BOOTSTRAP_MAX_CHARS,
    });
    const bootstrap = parseEncryptedMarketplaceBootstrap(text);
    const catalogDescriptor = resolveObjectDescriptor(bootstrap.catalog, sourceUrl, source.origin);
    const provenance = await verifyBootstrapProvenance(bootstrap, options);
    const lifecycleResult = options.observeLifecycle
      ? await fetchProtectedSourceLifecycle({
          sourceUrl,
          expectedSourceId: bootstrap.sourceId,
          expectedRevision: bootstrap.revision,
          pinnedPublicKey: options.publicKey,
          fetchFn: options.fetchFn,
          signal: options.signal,
        })
      : undefined;

    return {
      sourceUrl,
      sourceHost: source.host,
      origin: source.origin,
      bootstrap,
      catalogDescriptor: catalogDescriptor as EncryptedMarketplaceObjectDescriptor & {
        kind: 'catalog';
      },
      provenance,
      ...(lifecycleResult?.ok && lifecycleResult.observation
        ? { lifecycleObservation: lifecycleResult.observation }
        : {}),
    };
  } finally {
    lease.release();
  }
}

/** One-shot orchestration used when callers do not need a separate pre-unlock display phase. */
export async function openEncryptedCampaign(
  rawSourceUrl: string,
  passphrase: string,
  options: OpenEncryptedCampaignOptions = {}
): Promise<EncryptedCampaignSession> {
  const prepared = await prepareEncryptedCampaign(rawSourceUrl, options);
  return unlockPreparedEncryptedCampaign(prepared, passphrase, options);
}

/** Construct the dedicated Worker only after prepareEncryptedCampaign has authenticated policy. */
export async function unlockPreparedEncryptedCampaign(
  prepared: PreparedEncryptedCampaign,
  passphrase: string,
  options: UnlockEncryptedCampaignOptions = {}
): Promise<EncryptedCampaignSession> {
  const createWorker = options.createWorker ?? createBrowserMarketplaceCryptoWorker;
  let worker: MarketplaceCryptoWorkerLike | null = null;
  let rawRootKey: Uint8Array | null = null;
  let remembered = false;
  try {
    worker = createWorker();
    const deriveArgon2id = createMarketplaceCryptoWorkerDeriver(worker, {
      timeoutMs: options.workerTimeoutMs,
    });
    rawRootKey = await unwrapCatalogRootKey(
      {
        sourceId: prepared.bootstrap.sourceId,
        passphrase,
        slot: prepared.bootstrap.keySlots[0],
      },
      deriveArgon2id
    );
    const rootKey = await importMarketplaceRootKeyCapability(rawRootKey);
    const catalog = await loadEncryptedCampaignCatalog(prepared, rootKey, options);
    if (options.remember) {
      remembered = await rememberCampaignUnlock({
        sourceUrl: prepared.sourceUrl,
        sourceId: prepared.bootstrap.sourceId,
        revision: prepared.bootstrap.revision,
        rootKey: rawRootKey,
      });
    }
    return { prepared, catalog, rootKey, remembered, restored: false };
  } finally {
    rawRootKey?.fill(0);
    worker?.terminate?.();
  }
}

/** Restore a previously wrapped bearer capability without constructing a KDF Worker. */
export async function restorePreparedEncryptedCampaign(
  prepared: PreparedEncryptedCampaign,
  options: RestoreEncryptedCampaignOptions = {}
): Promise<EncryptedCampaignSession | null> {
  const restored = await restoreRememberedCampaignUnlock({
    sourceUrl: prepared.sourceUrl,
    sourceId: prepared.bootstrap.sourceId,
    revision: prepared.bootstrap.revision,
  });
  if (!restored) return null;
  try {
    const catalog = await loadEncryptedCampaignCatalog(prepared, restored.rootKey, options);
    return {
      prepared,
      catalog,
      rootKey: restored.rootKey,
      remembered: true,
      restored: true,
    };
  } catch (error) {
    if (!(error instanceof EncryptedMarketplaceAuthenticationError)) throw error;
    await deleteRememberedCampaignUnlockIfTokenMatches(prepared.sourceUrl, restored.token);
    return null;
  }
}

/** Lazily fetch/decrypt one declared scenario and run it through the ordinary import gate. */
export async function inspectEncryptedCampaignScenario(
  session: EncryptedCampaignSession,
  scenarioId: string,
  options: RestoreEncryptedCampaignOptions = {}
): Promise<ImportInspection> {
  const entry = session.catalog.entries.find(
    (candidate) =>
      candidate.ref.sourceId === session.catalog.source.id &&
      candidate.ref.scenarioId === scenarioId
  );
  if (!entry) throw consumerError('scenario-mismatch', 'Campaign scenario is not declared.');
  const descriptor = scenarioDescriptorForEntry(session.catalog, entry);
  const plaintext = await fetchHashAndDecryptObject(
    session.prepared,
    descriptor,
    session.rootKey,
    options
  );
  try {
    let text: string;
    try {
      text = textDecoder.decode(plaintext);
    } catch {
      throw consumerError('scenario-mismatch', 'Campaign scenario is not valid UTF-8.');
    }
    if (readScenarioId(text) !== entry.ref.scenarioId) {
      throw consumerError(
        'scenario-mismatch',
        'Campaign scenario identity does not match catalog.'
      );
    }
    return inspectImport(
      text,
      `decrypted campaign ${session.catalog.source.id}/${entry.ref.scenarioId}`
    );
  } finally {
    plaintext.fill(0);
  }
}

export interface EncryptedCampaignScenarioMedia {
  assets: EncryptedMarketplaceCatalogV2AssetObject[];
  mediaBytes: number;
}

/** Return the authenticated media dependency set declared for one media-capable Scenario. */
export function encryptedCampaignScenarioMedia(
  session: EncryptedCampaignSession,
  scenarioId: string
): EncryptedCampaignScenarioMedia {
  if (!isEncryptedMarketplaceMediaCatalog(session.catalog)) {
    return { assets: [], mediaBytes: 0 };
  }
  const entry = session.catalog.entries.find(
    (candidate) =>
      candidate.ref.sourceId === session.catalog.source.id &&
      candidate.ref.scenarioId === scenarioId
  );
  if (!entry) throw consumerError('scenario-mismatch', 'Campaign scenario is not declared.');
  const assetByRef = new Map<string, EncryptedMarketplaceCatalogV2AssetObject>(
    session.catalog.assets.map((asset) => [asset.assetRef, asset])
  );
  return {
    assets: entry.requiredAssets.map((assetRef) => {
      const asset = assetByRef.get(assetRef);
      if (!asset) throw consumerError('catalog-mismatch', 'Campaign asset is not declared.');
      return asset;
    }),
    mediaBytes: entry.mediaBytes,
  };
}

/** Return authenticated catalog cover metadata after unlock; v1/v2 entries have no cover projection. */
export function encryptedCampaignScenarioCover(
  session: EncryptedCampaignSession,
  scenarioId: string
): EncryptedMarketplaceCatalogV3Cover | null {
  if (session.catalog.format !== ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT) return null;
  const entry = session.catalog.entries.find(
    (candidate) =>
      candidate.ref.sourceId === session.catalog.source.id &&
      candidate.ref.scenarioId === scenarioId
  );
  if (!entry) throw consumerError('scenario-mismatch', 'Campaign scenario is not declared.');
  return entry.cover ?? null;
}

export function createBrowserMarketplaceCryptoWorker(): MarketplaceCryptoWorkerLike {
  return new Worker(new URL('./workers/marketplaceCrypto.worker.ts', import.meta.url), {
    type: 'module',
  });
}

function parseEncryptedCampaignCatalog(plaintext: Uint8Array): EncryptedCampaignCatalog {
  let format: unknown;
  try {
    const parsed = JSON.parse(textDecoder.decode(plaintext)) as { format?: unknown };
    format = parsed?.format;
  } catch {
    throw consumerError('catalog-mismatch', 'Campaign catalog is not valid UTF-8 JSON.');
  }
  if (format === ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT) {
    return parseEncryptedMarketplaceCatalogV3(plaintext);
  }
  if (format === ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT) {
    return parseEncryptedMarketplaceCatalogV2(plaintext);
  }
  return parseEncryptedMarketplaceCatalog(plaintext);
}

async function loadEncryptedCampaignCatalog(
  prepared: PreparedEncryptedCampaign,
  rootKey: CryptoKey,
  options: RestoreEncryptedCampaignOptions
): Promise<EncryptedCampaignCatalog> {
  const plaintext = await fetchHashAndDecryptObject(
    prepared,
    prepared.catalogDescriptor,
    rootKey,
    options
  );
  try {
    const catalog = parseEncryptedCampaignCatalog(plaintext);
    if (
      catalog.source.id !== prepared.bootstrap.sourceId ||
      catalog.source.revision !== prepared.bootstrap.revision
    ) {
      throw consumerError('catalog-mismatch', 'Campaign catalog does not match its bootstrap.');
    }
    if (isEncryptedMarketplaceMediaCatalog(catalog)) return catalog;
    return {
      ...catalog,
      objects: catalog.objects.map((descriptor) => ({
        ...descriptor,
        ...resolveObjectDescriptor(descriptor, prepared.sourceUrl, prepared.origin),
        sourceId: descriptor.sourceId,
        kind: 'scenario' as const,
      })) as SourceQualifiedEncryptedObjectDescriptor[],
    };
  } finally {
    plaintext.fill(0);
  }
}

async function fetchHashAndDecryptObject(
  prepared: PreparedEncryptedCampaign,
  descriptor: EncryptedMarketplaceObjectDescriptor,
  rootKey: CryptoKey,
  options: RestoreEncryptedCampaignOptions
): Promise<Uint8Array> {
  const resolved = resolveObjectDescriptor(descriptor, prepared.sourceUrl, prepared.origin);
  const lease = await fetchCampaignResponse(
    resolved.url,
    'object-fetch-failed',
    options.fetchFn,
    options.signal
  );
  try {
    assertSuccessfulResponse(lease.response, 'object-fetch-failed');
    assertPinnedResponseOrigin(lease.response, prepared.origin, resolved.url);
    const ciphertext = await readBoundedBinaryResponse(lease.response, {
      maxBytes: resolved.ciphertextSize,
      expectedBytes: resolved.ciphertextSize,
    });
    try {
      const actualHash = await sha256BytesHex(ciphertext);
      if (actualHash !== resolved.ciphertextSha256) {
        throw consumerError('object-hash-mismatch', 'Campaign object hash does not match.');
      }
      return await decryptMarketplaceObject({
        ciphertext,
        plaintextSize: resolved.plaintextSize,
        rootKey,
        rootSalt: decodeBase64Url(prepared.bootstrap.rootSalt),
        identity: {
          sourceId: prepared.bootstrap.sourceId,
          objectId: resolved.objectId,
          kind: resolved.kind,
        },
        noncePrefix: decodeBase64Url(resolved.noncePrefix),
      });
    } finally {
      ciphertext.fill(0);
    }
  } finally {
    lease.release();
  }
}

function scenarioPathDescriptor(
  descriptor: EncryptedMarketplaceCatalogV2ScenarioObject
): SourceQualifiedEncryptedObjectDescriptor {
  return {
    sourceId: descriptor.sourceId,
    objectId: descriptor.objectId,
    kind: 'scenario',
    url: descriptor.path,
    plaintextSize: descriptor.plaintextSize,
    ciphertextSize: descriptor.ciphertextSize,
    ciphertextSha256: descriptor.ciphertextSha256,
    chunkSize: descriptor.chunkSize,
    chunkCount: descriptor.chunkCount,
    noncePrefix: descriptor.noncePrefix,
  };
}

function scenarioDescriptorForEntry(
  catalog: EncryptedCampaignCatalog,
  entry: EncryptedCampaignCatalogEntry
): SourceQualifiedEncryptedObjectDescriptor {
  const descriptor = catalog.objects.find(
    (candidate) =>
      candidate.sourceId === catalog.source.id &&
      candidate.objectId === entry.objectId &&
      candidate.kind === 'scenario'
  );
  if (!descriptor) {
    throw consumerError('scenario-mismatch', 'Campaign scenario object is undeclared.');
  }
  return 'path' in descriptor
    ? scenarioPathDescriptor(descriptor)
    : (descriptor as SourceQualifiedEncryptedObjectDescriptor);
}

function resolveObjectDescriptor(
  descriptor: EncryptedMarketplaceObjectDescriptor,
  bootstrapUrl: string,
  pinnedOrigin: string
): EncryptedMarketplaceObjectDescriptor {
  const validated = validateEncryptedMarketplaceObjectDescriptor(descriptor, descriptor.kind);
  let resolved: URL;
  try {
    resolved = new URL(validated.url, bootstrapUrl);
  } catch {
    throw consumerError('object-url-invalid', 'Campaign object URL is invalid.');
  }
  if (
    (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') ||
    resolved.username ||
    resolved.password ||
    resolved.hash ||
    resolved.href.length > ENCRYPTED_MARKETPLACE_MAX_URL_LENGTH ||
    resolved.origin !== pinnedOrigin ||
    (resolved.protocol !== 'https:' && !isLoopbackHost(resolved.hostname))
  ) {
    throw consumerError('object-url-invalid', 'Campaign object URL is outside the source origin.');
  }
  return { ...validated, url: resolved.href };
}

async function verifyBootstrapProvenance(
  bootstrap: EncryptedMarketplaceBootstrap,
  anchor: CampaignTrustAnchor
): Promise<CampaignProvenance> {
  const pinnedKey = normalizePublicKey(anchor.publicKey);
  const signatureRequired = !!anchor.publicKey || anchor.integrityPolicy === 'signature-required';
  if (signatureRequired && (!pinnedKey || !bootstrap.signature)) {
    throw consumerError('signature-required', 'A required campaign signature is missing.');
  }
  if (pinnedKey) {
    const publicKeyBytes = edEtc.hexToBytes(pinnedKey);
    try {
      const verified = await ed25519Verify(
        edEtc.hexToBytes(bootstrap.signature?.value ?? ''),
        canonicalEncryptedMarketplaceBootstrapBytes(bootstrap),
        publicKeyBytes
      );
      if (!verified) throw new Error('invalid signature');
    } catch {
      throw consumerError('signature-invalid', 'Campaign signature verification failed.');
    }
    return {
      status: 'verified-pinned-signature',
      publicKey: pinnedKey,
      fingerprint: await sha256BytesHex(publicKeyBytes),
      ...(bootstrap.signature?.keyId ? { keyId: bootstrap.signature.keyId } : {}),
    };
  }
  return bootstrap.signature
    ? {
        status: 'unverified-signature',
        ...(bootstrap.signature.keyId ? { keyId: bootstrap.signature.keyId } : {}),
      }
    : { status: 'unsigned' };
}

interface CampaignResponseLease {
  response: Response;
  release: () => void;
}

async function fetchCampaignResponse(
  url: string,
  code: 'source-fetch-failed' | 'object-fetch-failed',
  fetchFn: typeof fetch = fetch,
  externalSignal?: AbortSignal
): Promise<CampaignResponseLease> {
  const controller = new AbortController();
  const onAbort = (): void => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted) controller.abort(externalSignal.reason);
  else externalSignal?.addEventListener('abort', onAbort, { once: true });
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const release = (): void => {
    clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', onAbort);
  };
  try {
    const response = await fetchFn(url, {
      method: 'GET',
      headers: { accept: 'application/json, application/octet-stream;q=0.9' },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'manual',
      signal: controller.signal,
    });
    return { response, release };
  } catch {
    release();
    throw consumerError(code, 'Campaign response could not be fetched.');
  }
}

function assertSuccessfulResponse(
  response: Response,
  code: 'source-fetch-failed' | 'object-fetch-failed'
): void {
  if (!response.ok || response.type === 'opaqueredirect') {
    void response.body?.cancel();
    throw consumerError(code, 'Campaign response was not successful.');
  }
}

function assertPinnedResponseOrigin(
  response: Response,
  pinnedOrigin: string,
  requestedUrl: string
): void {
  let finalUrl: URL;
  try {
    finalUrl = new URL(response.url || requestedUrl);
  } catch {
    throw consumerError('redirect-origin-mismatch', 'Campaign redirect target is invalid.');
  }
  if (finalUrl.origin !== pinnedOrigin) {
    void response.body?.cancel();
    throw consumerError(
      'redirect-origin-mismatch',
      'Campaign redirect left the pinned source origin.'
    );
  }
}

function readScenarioId(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as { id?: unknown; scenario?: { id?: unknown } };
    const id = parsed?.scenario?.id ?? parsed?.id;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

function strongestIntegrityPolicy(
  policies: Array<DeployIntegrityPolicy | undefined>
): DeployIntegrityPolicy | undefined {
  if (policies.includes('signature-required')) return 'signature-required';
  if (policies.includes('hash-required')) return 'hash-required';
  if (policies.includes('if-declared')) return 'if-declared';
  return undefined;
}

function normalizePublicKey(value: string | undefined): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(normalized) ? normalized : null;
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '[::1]') {
    return true;
  }
  return /^127(?:\.\d{1,3}){3}$/.test(host);
}

function consumerError(
  code: EncryptedCampaignConsumerErrorCode,
  message: string
): EncryptedCampaignConsumerError {
  return new EncryptedCampaignConsumerError(code, message);
}
