import type { Scenario } from '@/types/scenario';
import { scenarioAssetDependencies } from './assets/scenarioBundle';
import { getAsset } from './assets/assetStore';
import { getScenarioProvenance } from './scenarioProvenance';
import {
  inspectEncryptedCampaignScenario,
  normalizeEncryptedCampaignSourceUrl,
  prepareEncryptedCampaign,
  unlockPreparedEncryptedCampaign,
} from './encryptedMarketplaceConsumer';
import type { MarketplaceCryptoWorkerLike } from './encryptedMarketplaceArgon2';
import { verifyEncryptedCampaignMediaAvailability } from './encryptedMarketplaceMedia';
import { sha256BytesHex } from './encryptedMarketplace';

export const PROTECTED_PACKAGE_MEMORY_FALLBACK_BYTES = 64 * 1024 * 1024;

export interface ProtectedSelectionMissingAsset {
  scenarioId: string;
  scenarioTitle: string;
  nodeId: string;
  field: 'meta.cover.image' | 'video.src' | 'video.poster' | 'image.src';
  hash: string;
}

export interface ProtectedSelectionReport {
  scenarioCount: number;
  assetCount: number;
  mediaBytes: number;
  missing: ProtectedSelectionMissingAsset[];
  protectedScenarioIds: string[];
}

export async function inspectProtectedSelection(
  scenarios: Scenario[],
  options: {
    getAssetFn?: typeof getAsset;
    getProvenanceFn?: typeof getScenarioProvenance;
  } = {}
): Promise<ProtectedSelectionReport> {
  const getAssetFn = options.getAssetFn ?? getAsset;
  const getProvenanceFn = options.getProvenanceFn ?? getScenarioProvenance;
  const assets = new Map<string, Blob | null>();
  const missing: ProtectedSelectionMissingAsset[] = [];
  const protectedScenarioIds: string[] = [];

  for (const scenario of scenarios) {
    if (getProvenanceFn(scenario.id)) protectedScenarioIds.push(scenario.id);
    for (const dependency of scenarioAssetDependencies(scenario)) {
      if (!assets.has(dependency.hash))
        assets.set(dependency.hash, await getAssetFn(dependency.hash));
      if (!assets.get(dependency.hash)) {
        missing.push({
          scenarioId: scenario.id,
          scenarioTitle: scenario.meta.title,
          nodeId: dependency.nodeId,
          field: dependency.field,
          hash: dependency.hash,
        });
      }
    }
  }

  let mediaBytes = 0;
  for (const blob of assets.values()) {
    if (blob) mediaBytes = safeAdd(mediaBytes, blob.size);
  }
  return {
    scenarioCount: scenarios.length,
    assetCount: [...assets.values()].filter((blob): blob is Blob => !!blob).length,
    mediaBytes,
    missing,
    protectedScenarioIds,
  };
}

export function createOpaqueProtectedSourceIdentifiers(
  randomBytes: (length: number) => Uint8Array = secureRandomBytes
): { sourceId: string; revision: string } {
  const source = requireRandomBytes(randomBytes, 12);
  const revision = requireRandomBytes(randomBytes, 12);
  return {
    sourceId: `source-${toHex(source)}`,
    revision: `revision-${toHex(revision)}`,
  };
}

export function protectedPackageFilename(sourceName: string): string {
  const slug =
    sourceName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'protected-source';
  return `${slug}-protected.zip`;
}

export function buildProtectedParticipantLink(
  sourceUrl: string,
  appOrigin?: string,
  scenarioEntryId?: string
): string {
  const normalized = normalizeEncryptedCampaignSourceUrl(sourceUrl);
  const origin =
    appOrigin ?? (typeof window === 'undefined' ? 'https://cynar.io' : window.location.origin);
  const participant = new URL('/campaign', origin);
  const coordinates = new URLSearchParams({ source: normalized });
  if (scenarioEntryId) coordinates.set('entry', scenarioEntryId);
  participant.hash = coordinates.toString();
  return participant.href;
}

export function buildProtectedParticipantInstructions(participantLink: string): string {
  const participant = new URL(participantLink);
  const params = participant.hash
    ? new URLSearchParams(participant.hash.slice(1))
    : participant.searchParams;
  const source = params.get('source');
  const entry = params.get('entry');
  if (
    !source ||
    !entry ||
    params.getAll('source').length !== 1 ||
    params.getAll('entry').length !== 1 ||
    participant.pathname !== '/campaign' ||
    !['https:', 'http:'].includes(participant.protocol)
  ) {
    throw new Error('Participant instructions require a Scenario-targeted protected link.');
  }
  if (
    participant.username ||
    participant.password ||
    (participant.hash && participant.search) ||
    [...params.keys()].some((key) => key !== 'source' && key !== 'entry')
  ) {
    throw new Error('Participant instructions cannot include passwords or publisher pins.');
  }
  // Never copy a legacy query, even when those are the instructions' input.
  const link = buildProtectedParticipantLink(source, participant.origin, entry);
  return [
    'Participant instructions',
    `1. Open this link: ${link}`,
    '2. Enter the password sent separately.',
    '3. Choose Open & play to start the Scenario.',
    '4. When you finish, use Save results to create the result file.',
    '5. Return that file to the facilitator using the channel they provided.',
  ].join('\n');
}

export async function protectedPublisherFingerprint(publicKey: string): Promise<string> {
  if (!/^[0-9a-f]{64}$/i.test(publicKey)) throw new Error('Publisher public key is invalid.');
  return sha256BytesHex(fromHex(publicKey));
}

export interface VerifyHostedProtectedSourceOptions {
  sourceUrl: string;
  passphrase: string;
  publicKey: string;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
  createWorker?: () => MarketplaceCryptoWorkerLike;
}

export interface VerifyHostedProtectedSourceResult {
  sourceUrl: string;
  scenarios: number;
  assets: number;
  authenticatedMediaChunks: number;
  mediaBytes: number;
}

export async function verifyHostedProtectedSource(
  options: VerifyHostedProtectedSourceOptions
): Promise<VerifyHostedProtectedSourceResult> {
  const prepared = await prepareEncryptedCampaign(options.sourceUrl, {
    publicKey: options.publicKey,
    integrityPolicy: 'signature-required',
    fetchFn: options.fetchFn,
    signal: options.signal,
  });
  const session = await unlockPreparedEncryptedCampaign(prepared, options.passphrase, {
    remember: false,
    fetchFn: options.fetchFn,
    signal: options.signal,
    createWorker: options.createWorker,
  });
  for (const entry of session.catalog.entries) {
    const inspection = await inspectEncryptedCampaignScenario(session, entry.ref.scenarioId, {
      fetchFn: options.fetchFn,
      signal: options.signal,
    });
    if (!inspection.ok) {
      throw new Error(`Hosted Scenario ${JSON.stringify(entry.title)} failed import inspection.`);
    }
  }
  const media = await verifyEncryptedCampaignMediaAvailability(session, {
    fetchFn: options.fetchFn,
    signal: options.signal,
  });
  return {
    sourceUrl: prepared.sourceUrl,
    scenarios: session.catalog.entries.length,
    assets: media.assets,
    authenticatedMediaChunks: media.authenticatedChunks,
    mediaBytes: media.mediaBytes,
  };
}

function secureRandomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

function requireRandomBytes(
  randomBytes: (length: number) => Uint8Array,
  length: number
): Uint8Array {
  const value = randomBytes(length);
  if (!(value instanceof Uint8Array) || value.byteLength !== length) {
    throw new Error('Secure randomness failed while creating protected-source identifiers.');
  }
  return value;
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(value: string): Uint8Array {
  return Uint8Array.from({ length: value.length / 2 }, (_, index) =>
    Number.parseInt(value.slice(index * 2, index * 2 + 2), 16)
  );
}

function safeAdd(left: number, right: number): number {
  const total = left + right;
  if (!Number.isSafeInteger(total)) throw new Error('Protected-source byte total is too large.');
  return total;
}
