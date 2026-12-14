import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildHandoffInvite } from '@/lib/liveInvite';
import { createScenario, getScenarios } from '@/lib/storage';
import {
  HANDOFF_DURATION_MS,
  HANDOFF_RECEIVE_TIMEOUT_MS,
  MAX_HANDOFF_CONCURRENT_SENDS,
  receiveHandoff,
  startHandoffSender,
  type HandoffSenderStatus,
} from './handoffSession';
import { HANDOFF_ACTION, HANDOFF_APP_ID, MAX_SNAPSHOT_MESSAGE_CHARS } from './protocol';
import { validateHandoffMessage } from './validators';

const transport = vi.hoisted(() => ({
  join: vi.fn(),
  ready: vi.fn(async () => {}),
  path: { path: 'relay', rung: 'cynario-relay', sealing: 'app-aes-gcm' } as const,
  refuse: null as (Error & { reason?: string }) | null,
}));
vi.mock('@/lib/deployConfig', () => ({ initDeployConfig: vi.fn(async () => null) }));
vi.mock('./roomDerivation', () => ({
  deriveRoomCredentials: vi.fn(async () => ({ roomId: 'room', relayKey: 'key', password: 'pw' })),
}));
vi.mock('./collabTransport', () => ({
  resolveJoinRoom: () => {
    if (transport.refuse) throw transport.refuse;
    return transport.join;
  },
  isCollabTransportUnavailable: (error: unknown) =>
    error instanceof Error && error.name === 'CollabTransportUnavailableError',
  buildCollabRoomConfig: (appId: string, password: string) => ({ appId, password }),
  waitForCollabRoomReady: transport.ready,
  describeCollabTransport: () => transport.path,
}));

const hello = { v: 1, type: 'hello' };
const ack = { v: 1, type: 'ack', ok: true };
const offer = (scenarioJson: string) => ({ v: 1, type: 'offer', scenarioJson });
const meta = (sizeChars: number, title = 'Unverified label') => ({
  v: 1,
  type: 'meta',
  title,
  sizeChars,
});
const scenario = createScenario('Validated title');
const json = JSON.stringify(scenario);

function mockRoom(ids: string[] = ['a', 'b']) {
  const peers = new Set(ids);
  const action = {
    send: vi.fn<(raw: unknown, options: { target: string }) => Promise<void>>(async () => {}),
    onMessage: (_raw: unknown, _context: { peerId: string }): void | Promise<void> => {},
  };
  const room = {
    makeAction: vi.fn(() => action),
    leave: vi.fn(async () => {}),
    getPeers: () => Object.fromEntries([...peers].map((id) => [id, {}])),
    onPeerLeave: (_id: string) => {},
    onPeerJoin: (_id: string) => {},
  };
  transport.join.mockReturnValue(room);
  return {
    room,
    action,
    deliver: (peerId: string, raw: unknown) => action.onMessage(raw, { peerId }),
    depart: (peerId: string) => {
      peers.delete(peerId);
      room.onPeerLeave(peerId);
    },
  };
}

let abort: AbortController;
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  abort = new AbortController();
});
afterEach(() => {
  abort.abort();
  vi.useRealTimers();
});

async function receiver() {
  const mock = mockRoom();
  const onTitle = vi.fn();
  const result = receiveHandoff('test', onTitle, abort.signal);
  await vi.advanceTimersByTimeAsync(0);
  expect(mock.action.send).toHaveBeenCalledWith(hello, { target: 'a' });
  expect(mock.room.makeAction.mock.calls).toEqual([[HANDOFF_ACTION]]);
  return { ...mock, result, onTitle };
}

describe('QR handoff when the deploy refuses sharing', () => {
  afterEach(() => {
    transport.refuse = null;
  });

  function refusal(reason: string, message: string) {
    return Object.assign(new Error(message), { name: 'CollabTransportUnavailableError', reason });
  }

  it('the receiver says why at once, and offers a retry only when settings failed to load', async () => {
    transport.refuse = refusal(
      'config-unavailable',
      "Sharing is paused because this site's settings did not load."
    );
    const result = receiveHandoff('test', vi.fn(), abort.signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(await result).toEqual({
      ok: false,
      reason: 'unavailable',
      message: "Sharing is paused because this site's settings did not load.",
      retryable: true,
    });
    expect(transport.join).not.toHaveBeenCalled();

    transport.refuse = refusal('relay-url-invalid', 'bad relay');
    const second = receiveHandoff('test', vi.fn(), abort.signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(await second).toMatchObject({ reason: 'unavailable', retryable: false });
  });

  it('the sender rejects with the refusal instead of opening a room', async () => {
    transport.refuse = refusal('config-unavailable', 'paused');
    await expect(startHandoffSender('test', scenario, vi.fn(), abort.signal)).rejects.toMatchObject(
      { name: 'CollabTransportUnavailableError' }
    );
  });
});

describe('QR handoff wire messages', () => {
  it('checks version, tag, shape, size and labels without accepting live actions', () => {
    expect(validateHandoffMessage(hello)).toEqual(hello);
    expect(validateHandoffMessage({ ...hello, v: 3 })).toBeNull();
    expect(validateHandoffMessage({ ...hello, op: {} })).toBeNull();
    expect(validateHandoffMessage({ v: 1, type: 'op' })).toBeNull();
    expect(validateHandoffMessage({ ...offer('{}'), crdtDocs: {} })).toBeNull();
    expect(validateHandoffMessage(offer(''))).toBeNull();
    expect(validateHandoffMessage(meta(0))).toBeNull();
    expect(validateHandoffMessage(meta(2, 'x'.repeat(81)))).toBeNull();
    expect(validateHandoffMessage(meta(2, ' A\n‮B '))).toEqual(meta(2, 'AB'));
    expect(validateHandoffMessage(ack)).toEqual(ack);
    expect(validateHandoffMessage({ ...ack, reason: 'invalid' })).toBeNull();
    expect(validateHandoffMessage({ ...ack, ok: false, reason: 'bogus' })).toBeNull();
    expect(validateHandoffMessage(meta(MAX_SNAPSHOT_MESSAGE_CHARS + 1))).toBe('too-large');
    expect(validateHandoffMessage(offer('a'.repeat(MAX_SNAPSHOT_MESSAGE_CHARS)))).toBe('too-large');
  });

  it('builds a compact 68 character link with a fresh capability each time', () => {
    const invite = buildHandoffInvite('https://cynar.io');
    expect(invite.url).toMatch(/^https:\/\/cynar\.io\/receive#[A-Za-z0-9_-]{43}$/);
    expect(invite.url).toHaveLength(68);
    expect(buildHandoffInvite('https://cynar.io').capability).not.toBe(invite.capability);
  });
});

describe('sender', () => {
  it('joins only the handoff namespace, adds ten minutes on extend, and cannot reopen after expiry', async () => {
    const mock = mockRoom();
    const statuses: HandoffSenderStatus[] = [];
    const sender = await startHandoffSender(
      'test',
      scenario,
      (status) => statuses.push(status),
      abort.signal
    );
    expect(transport.join).toHaveBeenCalledWith({ appId: HANDOFF_APP_ID, password: 'pw' }, 'room');
    expect(mock.room.makeAction.mock.calls).toEqual([[HANDOFF_ACTION]]);
    expect(statuses.at(-1)?.expiresAt).toBe(1000 + HANDOFF_DURATION_MS);
    await vi.advanceTimersByTimeAsync(HANDOFF_DURATION_MS - 1);
    sender.extend();
    expect(statuses.at(-1)?.expiresAt).toBe(1000 + 2 * HANDOFF_DURATION_MS);
    await vi.advanceTimersByTimeAsync(HANDOFF_DURATION_MS + 1);
    expect(statuses.at(-1)?.expiresAt).toBeNull();
    await mock.deliver('a', hello);
    expect(mock.action.send).not.toHaveBeenCalled();
    sender.extend();
    expect(mock.room.leave).toHaveBeenCalledOnce();
  });

  it('sends only once per peer, targets the peer, and counts only its first success ack', async () => {
    const mock = mockRoom();
    const onStatus = vi.fn();
    await startHandoffSender('test', scenario, onStatus, abort.signal);
    await mock.deliver('b', ack);
    await mock.deliver('a', hello);
    await mock.deliver('a', hello);
    expect(mock.action.send.mock.calls).toEqual([
      [expect.objectContaining({ type: 'meta' }), { target: 'a' }],
      [expect.objectContaining({ type: 'offer' }), { target: 'a' }],
    ]);
    await mock.deliver('b', ack);
    await mock.deliver('a', ack);
    await mock.deliver('a', ack);
    expect(onStatus).toHaveBeenCalledTimes(2);
    expect(onStatus.mock.lastCall?.[0].receipts).toEqual([1000]);
  });

  it('limits concurrent sends and accepts a waiting peer on a later hello', async () => {
    const mock = mockRoom(['a', 'b', 'c', 'd', 'e']);
    await startHandoffSender('test', scenario, vi.fn(), abort.signal);
    await Promise.all(['a', 'b', 'c', 'd', 'e'].map((id) => mock.deliver(id, hello)));
    expect(mock.action.send).toHaveBeenCalledTimes(2 * MAX_HANDOFF_CONCURRENT_SENDS);
    await mock.deliver('a', ack);
    await mock.deliver('e', hello);
    expect(mock.action.send).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'offer' }), {
      target: 'e',
    });
  });
});

describe('receiver', () => {
  it('accepts only the first answering sender and saves once under a fresh ID', async () => {
    const { deliver, result, action, onTitle } = await receiver();
    await deliver('not-asked', meta(json.length));
    await deliver('b', offer(json));
    expect(getScenarios()).toEqual([]);
    await deliver('a', meta(json.length));
    await deliver('b', meta(json.length, 'Do not use this title'));
    await deliver('b', offer(json));
    expect(getScenarios()).toEqual([]);
    await deliver('a', offer(json));
    await deliver('a', offer(json));
    const [copy] = getScenarios();
    expect(getScenarios()).toHaveLength(1);
    expect(copy.id).not.toBe(scenario.id);
    expect(onTitle.mock.calls).toEqual([['Unverified label']]);
    expect(await result).toEqual({ ok: true, id: copy.id, title: 'Validated title' });
    expect(action.send).toHaveBeenLastCalledWith(ack, { target: 'a' });
  });

  it.each(['invalid', 'too-large'] as const)(
    'rejects a %s offer without saving',
    async (reason) => {
      const { deliver, result, action } = await receiver();
      const bad = reason === 'invalid' ? '{}' : 'a'.repeat(MAX_SNAPSHOT_MESSAGE_CHARS + 1);
      await deliver('a', meta(2));
      await deliver('a', offer(bad));
      expect(await result).toEqual({ ok: false, reason });
      expect(getScenarios()).toEqual([]);
      expect(action.send).toHaveBeenLastCalledWith({ ...ack, ok: false, reason }, { target: 'a' });
    }
  );

  it('never saves if the selected sender leaves before the full offer arrives', async () => {
    const { deliver, depart, result } = await receiver();
    await deliver('a', meta(json.length));
    depart('a');
    await deliver('a', offer(json));
    expect(await result).toEqual({ ok: false, reason: 'sender-left' });
    expect(getScenarios()).toEqual([]);
  });

  it('times out after twenty seconds without a sender', async () => {
    const { result } = await receiver();
    await vi.advanceTimersByTimeAsync(HANDOFF_RECEIVE_TIMEOUT_MS);
    expect(await result).toEqual({ ok: false, reason: 'timeout' });
    expect(getScenarios()).toEqual([]);
  });
});
