import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@/types/scenario';
import { presentationRunBinding } from './presentationEventLog';
import {
  PARTICIPANT_RELOAD_BINDING_FORMAT,
  PRESENTER_LAUNCH_TICKET_FORMAT,
  PRESENTER_PARTICIPANT_WINDOW_FEATURES,
  PRESENTER_PARTICIPANT_WINDOW_NAME,
  PRESENTER_RELOAD_BINDING_FORMAT,
  bindParticipantReloadSession,
  bindPresenterReloadSession,
  cleanupExpiredPresenterLaunchTickets,
  clearPresenterLaunchTickets,
  consumeParticipantLaunchTicket,
  createParticipantUrl,
  createPresenterUrl,
  focusParticipantWindow,
  inspectSerializedPresenterLaunchTicket,
  issueParticipantLaunchTicket,
  navigateReservedParticipantWindow,
  parseParticipantLaunch,
  parsePresenterLaunch,
  participantManualFallback,
  presenterLaunchTicketStorageKey,
  readParticipantReloadSession,
  readPresenterReloadSession,
  reloadBindingMatchesTicket,
  reserveParticipantWindow,
} from './presenterLaunch';
import type { PresenterStorageLike } from './presenterSession';

const CREATED = '2026-08-28T10:00:00.000Z';
const RUN_ID = '11111111-1111-4111-8111-111111111111';
const SESSION_NONCE = '22222222-2222-4222-8222-222222222222';
const ORIGIN = 'https://cynar.io';

class MemoryStorage implements PresenterStorageLike {
  readonly values = new Map<string, string>();
  get length(): number {
    return this.values.size;
  }
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }
}

function scenario(): Scenario {
  return {
    id: 'scenario-launch-contract',
    version: '3.0',
    startNodeId: 'start',
    meta: { title: 'Launch contract', created: CREATED, modified: CREATED },
    nodes: [
      {
        id: 'start',
        type: 'node',
        position: { x: 0, y: 0 },
        data: { title: 'Start', content: '', outputs: [] },
      },
    ],
    edges: [],
  };
}

beforeEach(() => localStorage.clear());

describe('closed Presenter URLs', () => {
  it('round-trips only strict presenter and participant coordinates', () => {
    expect(createPresenterUrl('scenario exact')).toBe('/presenter?id=scenario+exact');
    expect(createPresenterUrl('scenario exact', { aiFacilitation: true })).toBe(
      '/presenter?id=scenario+exact&ai=1'
    );
    expect(parsePresenterLaunch('?id=scenario+exact')).toEqual({ scenarioId: 'scenario exact' });
    expect(parsePresenterLaunch('?id=scenario+exact&ai=1')).toEqual({
      scenarioId: 'scenario exact',
      openAiFacilitation: true,
    });
    expect(parsePresenterLaunch('?id=one&id=two')).toEqual({ scenarioId: null });
    expect(parsePresenterLaunch('?id=one&ai=0')).toEqual({ scenarioId: null });
    expect(parsePresenterLaunch('?id=one&ai=1&ai=1')).toEqual({ scenarioId: null });
    expect(parsePresenterLaunch('?id=one&returnTo=https://evil.test')).toEqual({
      scenarioId: null,
    });

    const url = createParticipantUrl(RUN_ID);
    expect(url).toBe(`/presenter/participant?launch=1&ticket=${RUN_ID}`);
    expect(parseParticipantLaunch(new URL(url, ORIGIN).search)).toEqual({
      version: 1,
      ticketId: RUN_ID,
    });
    expect(parseParticipantLaunch(`?launch=1&ticket=${RUN_ID}&ticket=${RUN_ID}`)).toEqual({
      version: null,
      ticketId: null,
    });
    expect(parseParticipantLaunch(`?launch=1&ticket=${RUN_ID}&id=scenario`)).toEqual({
      version: null,
      ticketId: null,
    });
    expect(parseParticipantLaunch(`?${'x'.repeat(5000)}`)).toEqual({
      version: null,
      ticketId: null,
    });
  });

  it('refuses URL-only participant entry', () => {
    expect(
      consumeParticipantLaunchTicket(parseParticipantLaunch(''), ORIGIN, {
        storage: new MemoryStorage(),
      })
    ).toEqual({ status: 'url-refused' });
    expect(
      consumeParticipantLaunchTicket(parseParticipantLaunch(`?launch=1&ticket=${RUN_ID}`), ORIGIN, {
        storage: new MemoryStorage(),
      })
    ).toEqual({ status: 'missing' });
  });
});

describe('bounded one-use localStorage tickets', () => {
  it('issues a fresh exact ticket, consumes it once, and removes it', async () => {
    const value = scenario();
    const binding = await presentationRunBinding(value);
    const storage = new MemoryStorage();
    const issued = issueParticipantLaunchTicket(
      {
        scenarioId: value.id,
        runId: RUN_ID,
        binding,
        sessionNonce: SESSION_NONCE,
        expectedOrigin: ORIGIN,
        now: CREATED,
        ttlMs: 60_000,
      },
      storage
    );
    if (issued.status !== 'issued') throw new Error(issued.status);
    expect(issued.ticket).toMatchObject({
      format: PRESENTER_LAUNCH_TICKET_FORMAT,
      scenarioId: value.id,
      runId: RUN_ID,
      sessionNonce: SESSION_NONCE,
      expectedOrigin: ORIGIN,
    });
    const key = presenterLaunchTicketStorageKey(value.id, issued.ticketId);
    expect(storage.getItem(key)).not.toBeNull();

    const launch = parseParticipantLaunch(new URL(issued.url, ORIGIN).search);
    expect(
      consumeParticipantLaunchTicket(launch, ORIGIN, { now: '2026-08-28T10:00:30.000Z', storage })
    ).toEqual({ status: 'ok', ticket: issued.ticket });
    expect(storage.getItem(key)).toBeNull();
    expect(
      consumeParticipantLaunchTicket(launch, ORIGIN, { now: '2026-08-28T10:00:31.000Z', storage })
    ).toEqual({ status: 'missing' });
  });

  it('removes expired and consumed wrong-origin tickets, preserving unrelated Scenario tickets', async () => {
    const value = scenario();
    const binding = await presentationRunBinding(value);
    const storage = new MemoryStorage();
    const first = issueParticipantLaunchTicket(
      {
        scenarioId: value.id,
        runId: RUN_ID,
        binding,
        sessionNonce: SESSION_NONCE,
        expectedOrigin: ORIGIN,
        now: CREATED,
        ttlMs: 1_000,
      },
      storage
    );
    const other = issueParticipantLaunchTicket(
      {
        scenarioId: `${value.id}-other`,
        runId: RUN_ID,
        binding: { ...binding, scenarioId: `${value.id}-other` },
        sessionNonce: '33333333-3333-4333-8333-333333333333',
        expectedOrigin: ORIGIN,
        now: CREATED,
        ttlMs: 60_000,
      },
      storage
    );
    if (first.status !== 'issued' || other.status !== 'issued') throw new Error('issue');
    expect(cleanupExpiredPresenterLaunchTickets('2026-08-28T10:00:02.000Z', storage)).toBe(1);
    expect(storage.getItem(presenterLaunchTicketStorageKey(value.id, first.ticketId))).toBeNull();
    expect(
      storage.getItem(presenterLaunchTicketStorageKey(`${value.id}-other`, other.ticketId))
    ).not.toBeNull();

    const retry = issueParticipantLaunchTicket(
      {
        scenarioId: value.id,
        runId: RUN_ID,
        binding,
        sessionNonce: SESSION_NONCE,
        expectedOrigin: ORIGIN,
        now: CREATED,
      },
      storage
    );
    if (retry.status !== 'issued') throw new Error(retry.status);
    expect(
      consumeParticipantLaunchTicket(
        parseParticipantLaunch(new URL(retry.url, ORIGIN).search),
        'https://other.example',
        { now: CREATED, storage }
      )
    ).toEqual({ status: 'origin-mismatch' });
    expect(storage.getItem(presenterLaunchTicketStorageKey(value.id, retry.ticketId))).toBeNull();
  });

  it('rejects exact-key/version/cap violations and preserves unread future bytes until presented', async () => {
    const value = scenario();
    const binding = await presentationRunBinding(value);
    const ticket = {
      format: PRESENTER_LAUNCH_TICKET_FORMAT,
      v: 1,
      scenarioId: value.id,
      runId: RUN_ID,
      binding,
      sessionNonce: SESSION_NONCE,
      expectedOrigin: ORIGIN,
      createdAt: CREATED,
      expiresAt: '2026-08-28T10:01:00.000Z',
    };
    expect(
      inspectSerializedPresenterLaunchTicket(JSON.stringify({ ...ticket, extra: true }))
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedPresenterLaunchTicket(
        JSON.stringify({ ...ticket, format: 'cynario-presenter-launch-ticket/2', v: 2 })
      )
    ).toEqual({ status: 'refused-version' });
    expect(inspectSerializedPresenterLaunchTicket('x'.repeat(20_000))).toEqual({
      status: 'corrupt',
    });
  });

  it('prefix-clears only one Scenario ticket family', async () => {
    const value = scenario();
    const binding = await presentationRunBinding(value);
    const storage = new MemoryStorage();
    const one = issueParticipantLaunchTicket(
      { scenarioId: value.id, runId: RUN_ID, binding, expectedOrigin: ORIGIN, now: CREATED },
      storage
    );
    const two = issueParticipantLaunchTicket(
      {
        scenarioId: 'other',
        runId: RUN_ID,
        binding: { ...binding, scenarioId: 'other' },
        expectedOrigin: ORIGIN,
        now: CREATED,
      },
      storage
    );
    if (one.status !== 'issued' || two.status !== 'issued') throw new Error('issue');
    expect(clearPresenterLaunchTickets(value.id, storage)).toBe(1);
    expect(storage.getItem(presenterLaunchTicketStorageKey(value.id, one.ticketId))).toBeNull();
    expect(storage.getItem(presenterLaunchTicketStorageKey('other', two.ticketId))).not.toBeNull();
  });
});

describe('sessionStorage reload bindings', () => {
  it('stores exact participant and presenter bindings independently and matches the source ticket', async () => {
    const value = scenario();
    const binding = await presentationRunBinding(value);
    const ticket = {
      format: PRESENTER_LAUNCH_TICKET_FORMAT,
      v: 1 as const,
      scenarioId: value.id,
      runId: RUN_ID,
      binding,
      sessionNonce: SESSION_NONCE,
      expectedOrigin: ORIGIN,
      createdAt: CREATED,
      expiresAt: '2026-08-28T10:01:00.000Z',
    };
    const presenter = new MemoryStorage();
    const participant = new MemoryStorage();
    expect(bindPresenterReloadSession(ticket, presenter, CREATED)).toBe(true);
    expect(bindParticipantReloadSession(ticket, participant, CREATED)).toBe(true);
    const presenterRead = readPresenterReloadSession(presenter);
    const participantRead = readParticipantReloadSession(participant);
    expect(presenterRead).toMatchObject({
      status: 'ok',
      binding: { format: PRESENTER_RELOAD_BINDING_FORMAT },
    });
    expect(participantRead).toMatchObject({
      status: 'ok',
      binding: { format: PARTICIPANT_RELOAD_BINDING_FORMAT },
    });
    if (presenterRead.status !== 'ok' || participantRead.status !== 'ok') throw new Error('read');
    expect(reloadBindingMatchesTicket(presenterRead.binding, ticket)).toBe(true);
    expect(reloadBindingMatchesTicket(participantRead.binding, ticket)).toBe(true);
    expect(presenter.values).not.toEqual(participant.values);
  });

  it('refuses future reload bindings without deleting them', () => {
    const storage = new MemoryStorage();
    const raw = JSON.stringify({ format: 'cynario-presenter-reload/2', v: 2, keep: true });
    storage.setItem('cynario_presenter_reload_binding', raw);
    expect(readPresenterReloadSession(storage)).toEqual({ status: 'refused-version' });
    expect(storage.getItem('cynario_presenter_reload_binding')).toBe(raw);
  });
});

describe('stable participant window helpers', () => {
  it('reserves synchronously, navigates, focuses, and exposes a named manual fallback', () => {
    const focus = vi.fn();
    const participant = { closed: false, focus, location: { href: 'about:blank' } };
    const open = vi.fn((_url: string, _target: string, _features: string) => participant);
    const reserved = reserveParticipantWindow(open);
    expect(open).toHaveBeenCalledWith(
      '',
      PRESENTER_PARTICIPANT_WINDOW_NAME,
      PRESENTER_PARTICIPANT_WINDOW_FEATURES
    );
    expect(open.mock.calls[0]?.[2]).toContain('popup=yes');
    if (reserved.status !== 'reserved') throw new Error(reserved.status);
    const destination = createParticipantUrl(RUN_ID);
    expect(navigateReservedParticipantWindow(reserved, destination)).toBe(true);
    expect(participant.location.href).toBe(destination);
    expect(focusParticipantWindow(participant)).toBe(true);
    expect(focus).toHaveBeenCalledOnce();
    expect(participantManualFallback(destination)).toEqual({
      href: destination,
      target: PRESENTER_PARTICIPANT_WINDOW_NAME,
    });
  });

  it('reports popup blocking without retrying', () => {
    const open = vi.fn(() => null);
    expect(reserveParticipantWindow(open)).toEqual({ status: 'popup-blocked' });
    expect(open).toHaveBeenCalledOnce();
  });
});
