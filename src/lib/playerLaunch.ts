import { isProtectedReference } from './protectedNavigation';
import { sanitizeOverrides } from './runtime/testOverrides';
import type { Scenario } from '../types/scenario';

export const PLAYER_LAUNCH_VERSION = 1;
export const PLAYER_TEST_TICKET_FORMAT = 'cynario-player-test-ticket/1' as const;

const MAX_SEARCH_LENGTH = 4096;
const MAX_ID_LENGTH = 256;
const MAX_TICKET_LENGTH = 32 * 1024;
const MAX_NONCE_LENGTH = 96;

export type PlayerOrigin =
  | { kind: 'builder' }
  | { kind: 'scenarios' }
  | { kind: 'scenario-detail' }
  | { kind: 'marketplace-browse' }
  | { kind: 'marketplace-detail'; sourceId: string; entryId: string }
  | ({ kind: 'protected-shelf'; entryId: string } & ({ visit: string } | { savedId: string }))
  | { kind: 'shared-import' }
  | { kind: 'direct' };

export type MarketplacePlayerOrigin = Extract<
  PlayerOrigin,
  { kind: 'marketplace-browse' | 'marketplace-detail' }
>;

export interface ParsedPlayerLaunch {
  version: 1 | null;
  scenarioId: string | null;
  origin: PlayerOrigin;
  testTicketNonce: string | null;
  marketplaceAddComplete: boolean;
}

export interface PlayerExit {
  href: string;
  label: string;
  ariaLabel: string;
}

export interface PlayerRunContract {
  mode: 'play' | 'test';
  persistence: 'persisted' | 'ephemeral';
  resultExport: 'enabled' | 'disabled';
  startNodeId?: string;
  overrides?: Record<string, unknown>;
}

interface PlayerTestTicketV1 {
  format: typeof PLAYER_TEST_TICKET_FORMAT;
  scenarioId: string;
  startNodeId?: string;
  overrides: Record<string, unknown>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const DIRECT_ORIGIN: PlayerOrigin = { kind: 'direct' };
const STANDARD_RUN: PlayerRunContract = {
  mode: 'play',
  persistence: 'persisted',
  resultExport: 'enabled',
};

function isBoundedText(value: string | null, maxLength = MAX_ID_LENGTH): value is string {
  if (value === null || value.length === 0 || value.length > maxLength) return false;
  return [...value].every((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code >= 32 && code !== 127;
  });
}

function one(params: URLSearchParams, key: string, maxLength = MAX_ID_LENGTH): string | null {
  const values = params.getAll(key);
  if (values.length !== 1 || !isBoundedText(values[0], maxLength)) return null;
  return values[0];
}

function parseVersionedOrigin(params: URLSearchParams, fragment: string): PlayerOrigin {
  const raw = one(params, 'origin');
  if (raw === 'builder') return { kind: 'builder' };
  if (raw === 'scenarios') return { kind: 'scenarios' };
  if (raw === 'scenario-detail') return { kind: 'scenario-detail' };
  if (raw === 'marketplace') return { kind: 'marketplace-browse' };
  if (raw === 'shared') return { kind: 'shared-import' };
  if (raw === 'marketplace-detail') {
    const sourceId = one(params, 'originSource');
    const entryId = one(params, 'originEntry');
    return sourceId && entryId ? { kind: 'marketplace-detail', sourceId, entryId } : DIRECT_ORIGIN;
  }
  if (raw === 'protected') {
    const sourceId = one(params, 'originSourceId');
    const visit = one(params, 'originVisit');
    const entryId =
      fragment.length <= MAX_SEARCH_LENGTH
        ? one(new URLSearchParams(fragment.slice(1)), 'entry')
        : null;
    if (
      !entryId ||
      params.has('originSource') ||
      ['originSourceId', 'originVisit', 'originSaved'].filter((key) => params.has(key)).length !== 1
    )
      return DIRECT_ORIGIN;
    const savedId = one(params, 'id');
    // Older Player tabs may name the registration. Never copy that ID into
    // another request; this Player already names its saved Scenario.
    if (
      (one(params, 'originSaved') === '1' || isProtectedReference(sourceId)) &&
      isProtectedReference(savedId)
    )
      return { kind: 'protected-shelf', savedId, entryId };
    if (isProtectedReference(visit)) return { kind: 'protected-shelf', visit, entryId };
    return DIRECT_ORIGIN;
  }
  return DIRECT_ORIGIN;
}

/**
 * Parse only the closed player-launch vocabulary. Unknown versions, duplicate
 * coordinates, oversized input, and unrecognized origins collapse to direct.
 * returnTo, arbitrary paths, referrer, and browser history are never consulted.
 */
export function parsePlayerLaunch(search: string, fragment = ''): ParsedPlayerLaunch {
  if (typeof search !== 'string' || search.length > MAX_SEARCH_LENGTH) {
    return {
      version: null,
      scenarioId: null,
      origin: DIRECT_ORIGIN,
      testTicketNonce: null,
      marketplaceAddComplete: false,
    };
  }

  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const scenarioId = one(params, 'id');
  const launchVersion = one(params, 'launch', 8);
  if (launchVersion !== String(PLAYER_LAUNCH_VERSION)) {
    return {
      version: null,
      scenarioId,
      origin: one(params, 'from', 32) === 'builder' ? { kind: 'builder' } : DIRECT_ORIGIN,
      testTicketNonce: null,
      marketplaceAddComplete: false,
    };
  }

  const origin = parseVersionedOrigin(params, fragment);
  const marketplaceAddComplete =
    (origin.kind === 'marketplace-browse' || origin.kind === 'marketplace-detail') &&
    one(params, 'added', 8) === '1';
  return {
    version: PLAYER_LAUNCH_VERSION,
    scenarioId,
    origin,
    testTicketNonce: one(params, 'testTicket', MAX_NONCE_LENGTH),
    marketplaceAddComplete,
  };
}

function appendOrigin(params: URLSearchParams, origin: PlayerOrigin): void {
  switch (origin.kind) {
    case 'builder':
      params.set('origin', 'builder');
      break;
    case 'scenarios':
      params.set('origin', 'scenarios');
      break;
    case 'scenario-detail':
      params.set('origin', 'scenario-detail');
      break;
    case 'marketplace-browse':
      params.set('origin', 'marketplace');
      break;
    case 'marketplace-detail':
      params.set('origin', 'marketplace-detail');
      params.set('originSource', origin.sourceId);
      params.set('originEntry', origin.entryId);
      break;
    case 'protected-shelf':
      params.set('origin', 'protected');
      if ('visit' in origin) params.set('originVisit', origin.visit);
      else params.set('originSaved', '1');
      break;
    case 'shared-import':
      params.set('origin', 'shared');
      break;
    case 'direct':
      params.set('origin', 'direct');
      break;
  }
}

/** Build a same-origin Player destination from typed coordinates only. */
export function createPlayerUrl(
  scenarioId: string,
  origin: PlayerOrigin,
  options: { testTicketNonce?: string; marketplaceAddComplete?: boolean } = {}
): string {
  if (!isBoundedText(scenarioId)) throw new Error('Invalid Player scenario id.');
  let safeOrigin = origin;
  if (
    origin.kind === 'marketplace-detail' &&
    (!isBoundedText(origin.sourceId) || !isBoundedText(origin.entryId))
  ) {
    safeOrigin = DIRECT_ORIGIN;
  }
  if (origin.kind === 'protected-shelf') {
    if (
      !isProtectedReference('visit' in origin ? origin.visit : origin.savedId) ||
      ('savedId' in origin && origin.savedId !== scenarioId) ||
      !isBoundedText(origin.entryId)
    )
      safeOrigin = DIRECT_ORIGIN;
  }
  if (
    options.testTicketNonce !== undefined &&
    !isBoundedText(options.testTicketNonce, MAX_NONCE_LENGTH)
  ) {
    throw new Error('Invalid Player test ticket nonce.');
  }

  const params = new URLSearchParams({
    launch: String(PLAYER_LAUNCH_VERSION),
    id: scenarioId,
  });
  appendOrigin(params, safeOrigin);
  if (options.testTicketNonce) params.set('testTicket', options.testTicketNonce);
  if (
    options.marketplaceAddComplete &&
    (safeOrigin.kind === 'marketplace-browse' || safeOrigin.kind === 'marketplace-detail')
  ) {
    params.set('added', '1');
  }
  const target =
    safeOrigin.kind === 'protected-shelf'
      ? `#${new URLSearchParams({ entry: safeOrigin.entryId })}`
      : '';
  return `/player?${params.toString()}${target}`;
}

export function resolvePlayerExit(
  origin: PlayerOrigin,
  loadedScenario?: Pick<Scenario, 'id' | 'meta'> | null
): PlayerExit {
  switch (origin.kind) {
    case 'builder':
      if (loadedScenario && isBoundedText(loadedScenario.id)) {
        return {
          href: `/builder?id=${encodeURIComponent(loadedScenario.id)}`,
          label: 'Back to Builder',
          ariaLabel: `Back to Builder for ${loadedScenario.meta.title || 'this scenario'}`,
        };
      }
      break;
    case 'scenarios':
      return {
        href: '/scenarios',
        label: 'Back to My scenarios',
        ariaLabel: 'Back to My scenarios',
      };
    case 'scenario-detail':
      if (loadedScenario && isBoundedText(loadedScenario.id)) {
        const params = new URLSearchParams({ id: loadedScenario.id });
        return {
          href: `/scenarios/detail?${params.toString()}`,
          label: 'Back to Scenario Home',
          ariaLabel: `Back to Scenario Home for ${loadedScenario.meta.title || 'this scenario'}`,
        };
      }
      break;
    case 'marketplace-browse':
      return {
        href: '/marketplace',
        label: 'Back to Marketplace',
        ariaLabel: 'Back to Marketplace browse',
      };
    case 'marketplace-detail': {
      const params = new URLSearchParams({ source: origin.sourceId, id: origin.entryId });
      return {
        href: `/scenario?${params.toString()}`,
        label: 'Back to Scenario details',
        ariaLabel: 'Back to this Marketplace scenario’s details',
      };
    }
    case 'protected-shelf': {
      const params = new URLSearchParams(
        'visit' in origin ? { visit: origin.visit } : { saved: origin.savedId }
      );
      const target = new URLSearchParams({ entry: origin.entryId });
      return {
        href: `/campaign?${params.toString()}#${target}`,
        label: 'Back to protected source',
        ariaLabel: 'Back to this scenario in the protected source',
      };
    }
    case 'shared-import':
    case 'direct':
      break;
  }
  return {
    href: '/scenarios',
    label: 'Back to My scenarios',
    ariaLabel: 'Back to My scenarios',
  };
}

function testTicketStorageKey(nonce: string): string {
  return `cynario:player-test-ticket:${nonce}`;
}

function randomNonce(): string | null {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi) return null;
  if (typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  if (typeof cryptoApi.getRandomValues !== 'function') return null;
  const bytes = new Uint8Array(24);
  cryptoApi.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Issue the one-use Builder test capability. The ticket, not URL flags, binds
 * Scenario, optional custom start, and already-sanitized override values.
 */
export function issueBuilderTestLaunch(
  scenario: Scenario,
  options: { startNodeId?: string; overrides?: Record<string, unknown> } = {},
  storage: StorageLike = sessionStorage
): string | null {
  if (!isBoundedText(scenario.id)) return null;
  if (
    options.startNodeId !== undefined &&
    (!isBoundedText(options.startNodeId) ||
      !scenario.nodes.some((node) => node.id === options.startNodeId))
  ) {
    return null;
  }

  const ticket: PlayerTestTicketV1 = {
    format: PLAYER_TEST_TICKET_FORMAT,
    scenarioId: scenario.id,
    ...(options.startNodeId ? { startNodeId: options.startNodeId } : {}),
    overrides: sanitizeOverrides(scenario, options.overrides),
  };
  const serialized = JSON.stringify(ticket);
  if (serialized.length > MAX_TICKET_LENGTH) return null;

  const nonce = randomNonce();
  if (!nonce) return null;
  try {
    storage.setItem(testTicketStorageKey(nonce), serialized);
  } catch {
    return null;
  }
  return createPlayerUrl(scenario.id, { kind: 'builder' }, { testTicketNonce: nonce });
}

/**
 * Remove the issuer's ticket after window.open has synchronously cloned its
 * sessionStorage into the child. A later child opened from the same Builder tab
 * must not receive another copy of the capability.
 */
export function releaseBuilderTestLaunch(destination: string, storage?: StorageLike): boolean {
  const queryIndex = destination.indexOf('?');
  const launch = parsePlayerLaunch(queryIndex >= 0 ? destination.slice(queryIndex) : '');
  if (
    launch.version !== PLAYER_LAUNCH_VERSION ||
    launch.origin.kind !== 'builder' ||
    !launch.testTicketNonce
  ) {
    return false;
  }

  try {
    (storage ?? sessionStorage).removeItem(testTicketStorageKey(launch.testTicketNonce));
    return true;
  } catch {
    return false;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Consume and validate a one-use test ticket; every failure returns normal play. */
export function resolvePlayerRun(
  launch: ParsedPlayerLaunch,
  scenario: Scenario,
  storage: StorageLike = sessionStorage
): PlayerRunContract {
  const nonce = launch.testTicketNonce;
  if (!nonce || launch.version !== PLAYER_LAUNCH_VERSION) return { ...STANDARD_RUN };

  const key = testTicketStorageKey(nonce);
  let serialized: string | null = null;
  try {
    serialized = storage.getItem(key);
    storage.removeItem(key);
  } catch {
    return { ...STANDARD_RUN };
  }
  if (!serialized || serialized.length > MAX_TICKET_LENGTH) return { ...STANDARD_RUN };

  let raw: unknown;
  try {
    raw = JSON.parse(serialized);
  } catch {
    return { ...STANDARD_RUN };
  }
  if (!isPlainRecord(raw) || raw.format !== PLAYER_TEST_TICKET_FORMAT) return { ...STANDARD_RUN };
  if (raw.scenarioId !== scenario.id || raw.scenarioId !== launch.scenarioId) {
    return { ...STANDARD_RUN };
  }
  if (
    raw.startNodeId !== undefined &&
    (typeof raw.startNodeId !== 'string' ||
      !isBoundedText(raw.startNodeId) ||
      !scenario.nodes.some((node) => node.id === raw.startNodeId))
  ) {
    return { ...STANDARD_RUN };
  }

  return {
    mode: 'test',
    persistence: 'ephemeral',
    resultExport: 'disabled',
    ...(typeof raw.startNodeId === 'string' ? { startNodeId: raw.startNodeId } : {}),
    overrides: sanitizeOverrides(scenario, raw.overrides),
  };
}
