import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import { safeSetItem } from '@/lib/safeStorage';
import { uuid } from '@/lib/uuid';
import { isCanonicalUuidV4 } from '@/types/scenario';
import type { PresentationRunBinding } from './presentationEventLog';
import {
  isPresentationRunBinding,
  samePresentationRunBinding,
  type PresenterStorageLike,
} from './presenterSession';

export const PRESENTER_LAUNCH_VERSION = 1 as const;
export const PRESENTER_PARTICIPANT_WINDOW_NAME = 'cynario-participant' as const;
export const PRESENTER_PARTICIPANT_WINDOW_FEATURES =
  'popup=yes,width=1280,height=900,resizable=yes,scrollbars=yes' as const;
export const PRESENTER_LAUNCH_TICKET_FORMAT = 'cynario-presenter-launch-ticket/1' as const;
export const PRESENTER_RELOAD_BINDING_FORMAT = 'cynario-presenter-reload/1' as const;
export const PARTICIPANT_RELOAD_BINDING_FORMAT = 'cynario-participant-reload/1' as const;
export const PRESENTER_LAUNCH_TICKET_MAX_BYTES = 16 * 1024;
export const PRESENTER_LAUNCH_TICKET_TTL_MS = 60_000;
export const PRESENTER_LAUNCH_TICKET_MAX_TTL_MS = 5 * 60_000;
export const PRESENTER_MAX_ACTIVE_TICKETS_PER_SCENARIO = 32;

const MAX_SEARCH_LENGTH = 4_096;
const MAX_ID_LENGTH = 1_024;
const MAX_TICKET_ID_LENGTH = 128;
const TICKET_KEY_PREFIX = 'cynario_presenter_launch_ticket_';
const PRESENTER_RELOAD_KEY = 'cynario_presenter_reload_binding';
const PARTICIPANT_RELOAD_KEY = 'cynario_participant_reload_binding';
const encoder = new TextEncoder();

export interface ParsedPresenterLaunch {
  scenarioId: string | null;
  /** Presenter-only UI hint. It never creates, claims, prepares, or transfers a run. */
  openAiFacilitation?: boolean;
}

export interface ParsedParticipantLaunch {
  version: typeof PRESENTER_LAUNCH_VERSION | null;
  ticketId: string | null;
}

export interface PresenterLaunchTicketV1 {
  format: typeof PRESENTER_LAUNCH_TICKET_FORMAT;
  v: 1;
  scenarioId: string;
  runId: string;
  binding: PresentationRunBinding;
  sessionNonce: string;
  expectedOrigin: string;
  createdAt: string;
  expiresAt: string;
}

export interface PresenterReloadBindingV1 {
  format: typeof PRESENTER_RELOAD_BINDING_FORMAT;
  v: 1;
  scenarioId: string;
  runId: string;
  binding: PresentationRunBinding;
  sessionNonce: string;
  expectedOrigin: string;
  updatedAt: string;
}

export interface ParticipantReloadBindingV1 {
  format: typeof PARTICIPANT_RELOAD_BINDING_FORMAT;
  v: 1;
  scenarioId: string;
  runId: string;
  binding: PresentationRunBinding;
  sessionNonce: string;
  expectedOrigin: string;
  updatedAt: string;
}

export type LaunchTicketInspection =
  | { status: 'ok'; ticket: PresenterLaunchTicketV1 }
  | { status: 'refused-version' }
  | { status: 'corrupt' };

export type LaunchTicketConsumeResult =
  | { status: 'ok'; ticket: PresenterLaunchTicketV1 }
  | {
      status:
        | 'url-refused'
        | 'missing'
        | 'ambiguous'
        | 'expired'
        | 'origin-mismatch'
        | 'refused-version'
        | 'corrupt'
        | 'unavailable';
    };

export type IssueParticipantLaunchResult =
  | {
      status: 'issued';
      ticketId: string;
      url: string;
      ticket: PresenterLaunchTicketV1;
    }
  | { status: 'invalid' | 'capacity' | 'write-failed' | 'unavailable' };

export interface ParticipantWindowLike {
  readonly closed: boolean;
  focus(): void;
  location: { href: string };
}

export interface ReservedParticipantWindow {
  status: 'reserved';
  window: ParticipantWindowLike;
}

export type ParticipantWindowReservation =
  | ReservedParticipantWindow
  | { status: 'popup-blocked' }
  | { status: 'unavailable' };

function browserLocalStorage(): PresenterStorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function browserSessionStorage(): PresenterStorageLike | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

function encodeKeyPart(value: string): string {
  return encodeURIComponent(value);
}

export function presenterLaunchTicketStorageKey(scenarioId: string, ticketId: string): string {
  return `${TICKET_KEY_PREFIX}${encodeKeyPart(scenarioId)}::${encodeKeyPart(ticketId)}`;
}

function presenterLaunchTicketScenarioPrefix(scenarioId: string): string {
  return `${TICKET_KEY_PREFIX}${encodeKeyPart(scenarioId)}::`;
}

function validText(value: unknown, maxLength = MAX_ID_LENGTH): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) return false;
  return !Array.from(value).some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 0x1f || code === 0x7f;
  });
}

function validTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function validOrigin(value: unknown): value is string {
  if (!validText(value, 2_048)) return false;
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password &&
      url.origin === value &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

function one(params: URLSearchParams, key: string, maxLength = MAX_ID_LENGTH): string | null {
  const values = params.getAll(key);
  return values.length === 1 && validText(values[0], maxLength) ? values[0] : null;
}

function onlyKeys(params: URLSearchParams, allowed: readonly string[]): boolean {
  const expected = new Set(allowed);
  return Array.from(params.keys()).every((key) => expected.has(key));
}

export function createPresenterUrl(
  scenarioId: string,
  options: { aiFacilitation?: boolean } = {}
): string {
  if (!validText(scenarioId)) throw new Error('Invalid Presenter scenario id.');
  const params = new URLSearchParams({ id: scenarioId });
  if (options.aiFacilitation === true) params.set('ai', '1');
  return `/presenter?${params.toString()}`;
}

export function parsePresenterLaunch(search: string): ParsedPresenterLaunch {
  if (typeof search !== 'string' || search.length > MAX_SEARCH_LENGTH) return { scenarioId: null };
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  if (!onlyKeys(params, ['id', 'ai'])) return { scenarioId: null };
  const aiValues = params.getAll('ai');
  if (aiValues.length > 1 || (aiValues.length === 1 && aiValues[0] !== '1')) {
    return { scenarioId: null };
  }
  return {
    scenarioId: one(params, 'id'),
    ...(aiValues.length === 1 ? { openAiFacilitation: true } : {}),
  };
}

export function createParticipantUrl(ticketId: string): string {
  if (!isCanonicalUuidV4(ticketId)) {
    throw new Error('Invalid participant launch ticket id.');
  }
  const params = new URLSearchParams({
    launch: String(PRESENTER_LAUNCH_VERSION),
    ticket: ticketId,
  });
  return `/presenter/participant?${params.toString()}`;
}

export function parseParticipantLaunch(search: string): ParsedParticipantLaunch {
  if (typeof search !== 'string' || search.length > MAX_SEARCH_LENGTH) {
    return { version: null, ticketId: null };
  }
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  if (!onlyKeys(params, ['launch', 'ticket'])) return { version: null, ticketId: null };
  const launch = one(params, 'launch', 8);
  const ticketId = one(params, 'ticket', MAX_TICKET_ID_LENGTH);
  return launch === String(PRESENTER_LAUNCH_VERSION) && isCanonicalUuidV4(ticketId)
    ? { version: PRESENTER_LAUNCH_VERSION, ticketId }
    : { version: null, ticketId: null };
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
}

function formatStatus(value: unknown, format: string): 'known' | 'future' | 'corrupt' {
  const object = record(value);
  if (!object) return 'corrupt';
  if (typeof object.format === 'string' && object.format !== format) return 'future';
  if (typeof object.v === 'number' && object.v !== 1) return 'future';
  return object.format === format && object.v === 1 ? 'known' : 'corrupt';
}

function validTicket(value: unknown): value is PresenterLaunchTicketV1 {
  const ticket = record(value);
  return !!(
    ticket &&
    exactKeys(ticket, [
      'format',
      'v',
      'scenarioId',
      'runId',
      'binding',
      'sessionNonce',
      'expectedOrigin',
      'createdAt',
      'expiresAt',
    ]) &&
    ticket.format === PRESENTER_LAUNCH_TICKET_FORMAT &&
    ticket.v === 1 &&
    validText(ticket.scenarioId) &&
    isCanonicalUuidV4(ticket.runId) &&
    isPresentationRunBinding(ticket.binding) &&
    ticket.binding.scenarioId === ticket.scenarioId &&
    isCanonicalUuidV4(ticket.sessionNonce) &&
    validOrigin(ticket.expectedOrigin) &&
    validTimestamp(ticket.createdAt) &&
    validTimestamp(ticket.expiresAt) &&
    Date.parse(ticket.expiresAt) > Date.parse(ticket.createdAt) &&
    Date.parse(ticket.expiresAt) - Date.parse(ticket.createdAt) <=
      PRESENTER_LAUNCH_TICKET_MAX_TTL_MS
  );
}

export function serializePresenterLaunchTicket(ticket: PresenterLaunchTicketV1): string {
  return canonicalJson(jsonValue(ticket));
}

export function inspectSerializedPresenterLaunchTicket(raw: string): LaunchTicketInspection {
  if (encoder.encode(raw).byteLength > PRESENTER_LAUNCH_TICKET_MAX_BYTES) {
    return { status: 'corrupt' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { status: 'corrupt' };
  }
  const status = formatStatus(parsed, PRESENTER_LAUNCH_TICKET_FORMAT);
  if (status === 'future') return { status: 'refused-version' };
  return status === 'known' && validTicket(parsed)
    ? { status: 'ok', ticket: parsed }
    : { status: 'corrupt' };
}

function storageKeys(target: PresenterStorageLike): string[] | null {
  const keys: string[] = [];
  try {
    for (let index = 0; index < target.length; index += 1) {
      const key = target.key(index);
      if (key !== null) keys.push(key);
    }
    return keys;
  } catch {
    return null;
  }
}

function remove(target: PresenterStorageLike, key: string): boolean {
  try {
    target.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function cleanupExpiredPresenterLaunchTickets(
  at = new Date().toISOString(),
  target: PresenterStorageLike | null = browserLocalStorage()
): number {
  if (!target || !validTimestamp(at)) return 0;
  const keys = storageKeys(target);
  if (!keys) return 0;
  let removed = 0;
  for (const key of keys) {
    if (!key.startsWith(TICKET_KEY_PREFIX)) continue;
    let raw: string | null;
    try {
      raw = target.getItem(key);
    } catch {
      continue;
    }
    if (raw === null) continue;
    const inspected = inspectSerializedPresenterLaunchTicket(raw);
    if (inspected.status === 'ok' && Date.parse(inspected.ticket.expiresAt) <= Date.parse(at)) {
      if (remove(target, key)) removed += 1;
    }
  }
  return removed;
}

export function issueParticipantLaunchTicket(
  input: {
    scenarioId: string;
    runId: string;
    binding: PresentationRunBinding;
    expectedOrigin: string;
    sessionNonce?: string;
    now?: string;
    ttlMs?: number;
  },
  target: PresenterStorageLike | null = browserLocalStorage()
): IssueParticipantLaunchResult {
  if (!target) return { status: 'unavailable' };
  const now = input.now ?? new Date().toISOString();
  const ttlMs = input.ttlMs ?? PRESENTER_LAUNCH_TICKET_TTL_MS;
  const sessionNonce = input.sessionNonce ?? uuid();
  if (
    !validText(input.scenarioId) ||
    !isCanonicalUuidV4(input.runId) ||
    !isPresentationRunBinding(input.binding) ||
    input.binding.scenarioId !== input.scenarioId ||
    !validOrigin(input.expectedOrigin) ||
    !isCanonicalUuidV4(sessionNonce) ||
    !validTimestamp(now) ||
    !Number.isSafeInteger(ttlMs) ||
    ttlMs <= 0 ||
    ttlMs > PRESENTER_LAUNCH_TICKET_MAX_TTL_MS
  ) {
    return { status: 'invalid' };
  }
  cleanupExpiredPresenterLaunchTickets(now, target);
  const keys = storageKeys(target);
  if (!keys) return { status: 'unavailable' };
  const scenarioPrefix = presenterLaunchTicketScenarioPrefix(input.scenarioId);
  if (
    keys.filter((key) => key.startsWith(scenarioPrefix)).length >=
    PRESENTER_MAX_ACTIVE_TICKETS_PER_SCENARIO
  ) {
    return { status: 'capacity' };
  }

  const ticketId = uuid();
  if (!isCanonicalUuidV4(ticketId)) return { status: 'invalid' };
  const ticket: PresenterLaunchTicketV1 = {
    format: PRESENTER_LAUNCH_TICKET_FORMAT,
    v: 1,
    scenarioId: input.scenarioId,
    runId: input.runId,
    binding: input.binding,
    sessionNonce,
    expectedOrigin: input.expectedOrigin,
    createdAt: now,
    expiresAt: new Date(Date.parse(now) + ttlMs).toISOString(),
  };
  const raw = serializePresenterLaunchTicket(ticket);
  if (encoder.encode(raw).byteLength > PRESENTER_LAUNCH_TICKET_MAX_BYTES) {
    return { status: 'invalid' };
  }
  const key = presenterLaunchTicketStorageKey(input.scenarioId, ticketId);
  const landed =
    target === browserLocalStorage()
      ? safeSetItem(key, raw)
      : (() => {
          try {
            target.setItem(key, raw);
            return true;
          } catch {
            return false;
          }
        })();
  return landed
    ? { status: 'issued', ticketId, url: createParticipantUrl(ticketId), ticket }
    : { status: 'write-failed' };
}

function ticketKeysForId(target: PresenterStorageLike, ticketId: string): string[] | null {
  const suffix = `::${encodeKeyPart(ticketId)}`;
  const keys = storageKeys(target);
  return keys?.filter((key) => key.startsWith(TICKET_KEY_PREFIX) && key.endsWith(suffix)) ?? null;
}

export function consumeParticipantLaunchTicket(
  launch: ParsedParticipantLaunch,
  expectedOrigin: string,
  options: { now?: string; storage?: PresenterStorageLike | null } = {}
): LaunchTicketConsumeResult {
  if (
    launch.version !== PRESENTER_LAUNCH_VERSION ||
    !launch.ticketId ||
    !validOrigin(expectedOrigin)
  ) {
    return { status: 'url-refused' };
  }
  const target = options.storage === undefined ? browserLocalStorage() : options.storage;
  if (!target) return { status: 'unavailable' };
  const keys = ticketKeysForId(target, launch.ticketId);
  if (!keys) return { status: 'unavailable' };
  if (keys.length === 0) return { status: 'missing' };
  if (keys.length !== 1) return { status: 'ambiguous' };
  const key = keys[0];
  let raw: string | null;
  try {
    raw = target.getItem(key);
    target.removeItem(key);
  } catch {
    return { status: 'unavailable' };
  }
  if (raw === null) return { status: 'missing' };
  const inspected = inspectSerializedPresenterLaunchTicket(raw);
  if (inspected.status !== 'ok') return inspected;
  const now = options.now ?? new Date().toISOString();
  if (!validTimestamp(now)) return { status: 'corrupt' };
  if (Date.parse(inspected.ticket.expiresAt) <= Date.parse(now)) return { status: 'expired' };
  if (inspected.ticket.expectedOrigin !== expectedOrigin) return { status: 'origin-mismatch' };
  return { status: 'ok', ticket: inspected.ticket };
}

function validReloadBinding<T extends PresenterReloadBindingV1 | ParticipantReloadBindingV1>(
  value: unknown,
  format: T['format']
): value is T {
  const binding = record(value);
  return !!(
    binding &&
    exactKeys(binding, [
      'format',
      'v',
      'scenarioId',
      'runId',
      'binding',
      'sessionNonce',
      'expectedOrigin',
      'updatedAt',
    ]) &&
    binding.format === format &&
    binding.v === 1 &&
    validText(binding.scenarioId) &&
    isCanonicalUuidV4(binding.runId) &&
    isPresentationRunBinding(binding.binding) &&
    binding.binding.scenarioId === binding.scenarioId &&
    isCanonicalUuidV4(binding.sessionNonce) &&
    validOrigin(binding.expectedOrigin) &&
    validTimestamp(binding.updatedAt)
  );
}

function writeReloadBinding(
  key: string,
  value: PresenterReloadBindingV1 | ParticipantReloadBindingV1,
  target: PresenterStorageLike | null
): boolean {
  if (!target) return false;
  try {
    target.setItem(key, canonicalJson(jsonValue(value)));
    return true;
  } catch {
    return false;
  }
}

function reloadValue(
  input: Pick<
    PresenterLaunchTicketV1,
    'scenarioId' | 'runId' | 'binding' | 'sessionNonce' | 'expectedOrigin'
  >,
  format: typeof PRESENTER_RELOAD_BINDING_FORMAT | typeof PARTICIPANT_RELOAD_BINDING_FORMAT,
  updatedAt: string
): PresenterReloadBindingV1 | ParticipantReloadBindingV1 {
  return {
    format,
    v: 1,
    scenarioId: input.scenarioId,
    runId: input.runId,
    binding: input.binding,
    sessionNonce: input.sessionNonce,
    expectedOrigin: input.expectedOrigin,
    updatedAt,
  } as PresenterReloadBindingV1 | ParticipantReloadBindingV1;
}

export function bindPresenterReloadSession(
  ticket: PresenterLaunchTicketV1,
  target: PresenterStorageLike | null = browserSessionStorage(),
  updatedAt = new Date().toISOString()
): boolean {
  if (!validTicket(ticket) || !validTimestamp(updatedAt)) return false;
  return writeReloadBinding(
    PRESENTER_RELOAD_KEY,
    reloadValue(ticket, PRESENTER_RELOAD_BINDING_FORMAT, updatedAt),
    target
  );
}

export function bindParticipantReloadSession(
  ticket: PresenterLaunchTicketV1,
  target: PresenterStorageLike | null = browserSessionStorage(),
  updatedAt = new Date().toISOString()
): boolean {
  if (!validTicket(ticket) || !validTimestamp(updatedAt)) return false;
  return writeReloadBinding(
    PARTICIPANT_RELOAD_KEY,
    reloadValue(ticket, PARTICIPANT_RELOAD_BINDING_FORMAT, updatedAt),
    target
  );
}

function readReloadBinding<T extends PresenterReloadBindingV1 | ParticipantReloadBindingV1>(
  key: string,
  format: T['format'],
  target: PresenterStorageLike | null
):
  | { status: 'ok'; binding: T }
  | { status: 'none' | 'refused-version' | 'corrupt' | 'unavailable' } {
  if (!target) return { status: 'unavailable' };
  let raw: string | null;
  try {
    raw = target.getItem(key);
  } catch {
    return { status: 'unavailable' };
  }
  if (raw === null) return { status: 'none' };
  if (encoder.encode(raw).byteLength > PRESENTER_LAUNCH_TICKET_MAX_BYTES)
    return { status: 'corrupt' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { status: 'corrupt' };
  }
  const status = formatStatus(parsed, format);
  if (status === 'future') return { status: 'refused-version' };
  return status === 'known' && validReloadBinding<T>(parsed, format)
    ? { status: 'ok', binding: parsed }
    : { status: 'corrupt' };
}

export function readPresenterReloadSession(
  target: PresenterStorageLike | null = browserSessionStorage()
) {
  return readReloadBinding<PresenterReloadBindingV1>(
    PRESENTER_RELOAD_KEY,
    PRESENTER_RELOAD_BINDING_FORMAT,
    target
  );
}

export function readParticipantReloadSession(
  target: PresenterStorageLike | null = browserSessionStorage()
) {
  return readReloadBinding<ParticipantReloadBindingV1>(
    PARTICIPANT_RELOAD_KEY,
    PARTICIPANT_RELOAD_BINDING_FORMAT,
    target
  );
}

export function reloadBindingMatchesTicket(
  binding: PresenterReloadBindingV1 | ParticipantReloadBindingV1,
  ticket: PresenterLaunchTicketV1
): boolean {
  return (
    binding.scenarioId === ticket.scenarioId &&
    binding.runId === ticket.runId &&
    binding.sessionNonce === ticket.sessionNonce &&
    binding.expectedOrigin === ticket.expectedOrigin &&
    samePresentationRunBinding(binding.binding, ticket.binding)
  );
}

export function clearPresenterReloadSession(
  target: PresenterStorageLike | null = browserSessionStorage()
): boolean {
  return target ? remove(target, PRESENTER_RELOAD_KEY) : false;
}

export function clearParticipantReloadSession(
  target: PresenterStorageLike | null = browserSessionStorage()
): boolean {
  return target ? remove(target, PARTICIPANT_RELOAD_KEY) : false;
}

export function clearPresenterLaunchTickets(
  scenarioId: string,
  target: PresenterStorageLike | null = browserLocalStorage()
): number {
  if (!target) return 0;
  const keys = storageKeys(target);
  if (!keys) return 0;
  const prefix = presenterLaunchTicketScenarioPrefix(scenarioId);
  let removed = 0;
  for (const key of keys) {
    if (key.startsWith(prefix) && remove(target, key)) removed += 1;
  }
  return removed;
}

export function reserveParticipantWindow(
  openWindow: (url: string, target: string, features: string) => ParticipantWindowLike | null = (
    url,
    target,
    features
  ) => window.open(url, target, features) as unknown as ParticipantWindowLike | null
): ParticipantWindowReservation {
  try {
    // An empty URL reuses an existing named participant without navigating it
    // away. `about:blank` would destroy the active participant runtime before a
    // replacement ticket was ready.
    const participant = openWindow(
      '',
      PRESENTER_PARTICIPANT_WINDOW_NAME,
      PRESENTER_PARTICIPANT_WINDOW_FEATURES
    );
    return participant ? { status: 'reserved', window: participant } : { status: 'popup-blocked' };
  } catch {
    return { status: 'unavailable' };
  }
}

export function navigateReservedParticipantWindow(
  reserved: ReservedParticipantWindow,
  destination: string
): boolean {
  if (!destination.startsWith('/presenter/participant?')) return false;
  try {
    if (reserved.window.closed) return false;
    reserved.window.location.href = destination;
    return true;
  } catch {
    return false;
  }
}

export function focusParticipantWindow(participant: ParticipantWindowLike | null): boolean {
  try {
    if (!participant || participant.closed) return false;
    participant.focus();
    return true;
  } catch {
    return false;
  }
}

export function participantManualFallback(destination: string): {
  href: string;
  target: typeof PRESENTER_PARTICIPANT_WINDOW_NAME;
} | null {
  return destination.startsWith('/presenter/participant?')
    ? { href: destination, target: PRESENTER_PARTICIPANT_WINDOW_NAME }
    : null;
}
