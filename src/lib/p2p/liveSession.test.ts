import { diagnosticBuffer } from '@/lib/telemetry/ringBuffer';
import * as milestones from '@/lib/telemetry/milestones';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { currentScenario, getActorId, updateNodeData } from '@/stores/scenarioStore';
import { clearHistory, undo } from '@/stores/historyStore';
import type { Scenario } from '@/types/scenario';
import type { NodeUpdateOperation } from '@/types/operations';
import { buildLiveInvite } from '@/lib/liveInvite';
import { PROTOCOL_VERSION } from './protocol';

const mocks = vi.hoisted(() => ({
  deriveRoomCredentials: vi.fn(),
  resolveJoinRoom: vi.fn(),
  buildCollabRoomConfig: vi.fn(() => ({})),
  waitForCollabRoomReady: vi.fn().mockResolvedValue(undefined),
  describeCollabTransport: vi.fn(() => ({
    path: 'relay',
    rung: 'cynario-relay',
    sealing: 'app-aes-gcm',
  })),
  initDeployConfig: vi.fn().mockResolvedValue(null),
  inspectImport: vi.fn(),
  saveScenario: vi.fn(),
}));

vi.mock('trystero', () => ({ selfId: 'self-test' }));
vi.mock('./roomDerivation', () => ({ deriveRoomCredentials: mocks.deriveRoomCredentials }));
vi.mock('./collabTransport', () => ({
  resolveJoinRoom: mocks.resolveJoinRoom,
  buildCollabRoomConfig: mocks.buildCollabRoomConfig,
  waitForCollabRoomReady: mocks.waitForCollabRoomReady,
  describeCollabTransport: mocks.describeCollabTransport,
  isCollabTransportUnavailable: (error: unknown) =>
    error instanceof Error && error.name === 'CollabTransportUnavailableError',
}));
vi.mock('@/lib/deployConfig', () => ({ initDeployConfig: mocks.initDeployConfig }));
vi.mock('@/lib/storage', () => ({
  inspectImport: mocks.inspectImport,
  saveScenario: mocks.saveScenario,
}));

import {
  bootstrapLiveSession,
  startLiveSession,
  endLiveSession,
  liveSessionError,
  liveSessionStatus,
  MAX_RECONNECT_BUFFERED_LOCAL_OPS,
} from './liveSession';

interface FakeAction {
  send: ReturnType<typeof vi.fn>;
  onMessage?: (payload: unknown, context: { peerId: string }) => void | Promise<void>;
}

function scenario(id = 'remote-scenario'): Scenario {
  return {
    id,
    version: '2',
    meta: {
      title: 'Remote Scenario',
      created: '2026-07-31T00:00:00.000Z',
      modified: '2026-07-31T00:00:00.000Z',
    },
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: { title: 'Start', content: 'Hello', outputs: [] },
      },
    ],
    edges: [],
    startNodeId: 'start',
  };
}

function fakeRoom(peers: Record<string, unknown> = {}) {
  const actions = new Map<string, FakeAction>();
  const room = {
    makeAction(name: string) {
      const action: FakeAction = { send: vi.fn().mockResolvedValue(undefined) };
      actions.set(name, action);
      return action;
    },
    getPeers: vi.fn(() => peers),
    leave: vi.fn().mockResolvedValue(undefined),
    onPeerJoin: undefined as ((peerId: string) => void) | undefined,
    onPeerLeave: undefined as ((peerId: string) => void) | undefined,
  };
  return { room, actions };
}

function capability(): string {
  return buildLiveInvite('https://example.test').capability;
}

function remoteTitleOp(scenarioId: string, actorId: string, title: string, seq = 1) {
  return {
    v: PROTOCOL_VERSION,
    op: {
      id: `${actorId}-${seq}`,
      type: 'node:update',
      timestamp: Date.now(),
      scenarioId,
      actorId,
      seq,
      payload: { nodeId: 'start', updates: { data: { title } } },
      inverse: { nodeId: 'start', previousState: { data: { title: 'Start' } } },
    },
  };
}

beforeEach(() => {
  currentScenario.set(null);
  clearHistory();
  mocks.deriveRoomCredentials.mockReset().mockResolvedValue({
    roomId: 'room-id',
    password: 'password',
    relayKey: 'relay-key',
  });
  mocks.resolveJoinRoom.mockReset();
  mocks.buildCollabRoomConfig.mockClear();
  mocks.waitForCollabRoomReady.mockReset().mockResolvedValue(undefined);
  mocks.initDeployConfig.mockReset().mockResolvedValue(null);
  mocks.inspectImport.mockReset();
  mocks.saveScenario.mockReset();
});

afterEach(async () => {
  await endLiveSession();
  vi.restoreAllMocks();
  currentScenario.set(null);
});

describe('live co-editing transport path', () => {
  it('reports the configured relay path while joined and clears it on end', async () => {
    const { getTransportPaths } = await import('./transportPath');
    const { room } = fakeRoom();
    mocks.resolveJoinRoom.mockReturnValue(() => room);
    const pending = bootstrapLiveSession(capability(), { timeoutMs: 200 });
    await vi.waitFor(() =>
      expect(getTransportPaths().live).toEqual({
        path: 'relay',
        rung: 'cynario-relay',
        sealing: 'app-aes-gcm',
      })
    );
    expect(mocks.describeCollabTransport).toHaveBeenCalled();
    await pending;
    await endLiveSession();
    expect(getTransportPaths().live).toBeUndefined();
  });
});

describe('compact live bootstrap', () => {
  it('rejects malformed capabilities before deriving or joining a room', async () => {
    const result = await bootstrapLiveSession('not-a-capability');

    expect(result).toMatchObject({ ok: false, reason: 'invalid-capability' });
    expect(mocks.deriveRoomCredentials).not.toHaveBeenCalled();
    expect(mocks.resolveJoinRoom).not.toHaveBeenCalled();
  });

  it('times out honestly when no ready peer supplies a Scenario', async () => {
    const { room } = fakeRoom();
    mocks.resolveJoinRoom.mockReturnValue(() => room);

    const result = await bootstrapLiveSession(capability(), { timeoutMs: 5 });

    expect(result).toMatchObject({ ok: false, reason: 'no-ready-peer' });
    expect(get(currentScenario)).toBeNull();
    expect(mocks.saveScenario).not.toHaveBeenCalled();
  });

  it('adopts a validated snapshot only after it is persisted', async () => {
    const { room, actions } = fakeRoom();
    const remote = scenario();
    const persisted = scenario('persisted-scenario');
    mocks.resolveJoinRoom.mockReturnValue(() => room);
    mocks.inspectImport.mockReturnValue({ ok: true, scenario: remote });
    mocks.saveScenario.mockReturnValue({ persisted: true, scenario: persisted });

    const resultPromise = bootstrapLiveSession(capability(), { timeoutMs: 1000 });
    await vi.waitFor(() => expect(actions.get('snapshot')?.onMessage).toBeTypeOf('function'));
    actions.get('snapshot')!.onMessage!(
      { v: PROTOCOL_VERSION, scenarioJson: JSON.stringify(remote) },
      { peerId: 'ready-peer' }
    );
    const result = await resultPromise;

    expect(mocks.inspectImport).toHaveBeenCalledOnce();
    expect(mocks.saveScenario).toHaveBeenCalledWith(remote);
    expect(result).toEqual({ ok: true, scenarioId: 'persisted-scenario' });
    expect(get(currentScenario)?.id).toBe('persisted-scenario');
  });

  it('fails without adopting state when persistence fails', async () => {
    const { room, actions } = fakeRoom();
    const remote = scenario();
    mocks.resolveJoinRoom.mockReturnValue(() => room);
    mocks.inspectImport.mockReturnValue({ ok: true, scenario: remote });
    mocks.saveScenario.mockReturnValue({ persisted: false, scenario: remote });

    const resultPromise = bootstrapLiveSession(capability(), { timeoutMs: 1000 });
    await vi.waitFor(() => expect(actions.get('snapshot')?.onMessage).toBeTypeOf('function'));
    actions.get('snapshot')!.onMessage!(
      { v: PROTOCOL_VERSION, scenarioJson: JSON.stringify(remote) },
      { peerId: 'ready-peer' }
    );
    const result = await resultPromise;

    expect(result).toMatchObject({ ok: false, reason: 'save-failed' });
    expect(get(currentScenario)).toBeNull();
  });

  it('reports synchronous transport setup failure without creating a Scenario', async () => {
    mocks.resolveJoinRoom.mockReturnValue(() => {
      throw new Error('transport unavailable');
    });

    const result = await bootstrapLiveSession(capability(), { timeoutMs: 1000 });

    expect(result).toMatchObject({ ok: false, reason: 'network-blocked' });
    expect(get(currentScenario)).toBeNull();
  });

  it('a transport policy refusal reaches the user in its own plain words', async () => {
    const message =
      "Sharing is paused because this site's settings did not load. Check your connection and try again.";
    mocks.resolveJoinRoom.mockImplementation(() => {
      throw Object.assign(new Error(message), { name: 'CollabTransportUnavailableError' });
    });

    const result = await bootstrapLiveSession(capability(), { timeoutMs: 1000 });

    expect(result).toMatchObject({ ok: false, reason: 'network-blocked', message });
    expect(get(currentScenario)).toBeNull();
  });

  it('waits for deploy transport policy before resolving the room strategy', async () => {
    let resolveConfig!: () => void;
    mocks.initDeployConfig.mockReturnValue(
      new Promise<null>((resolve) => {
        resolveConfig = () => resolve(null);
      })
    );
    const { room } = fakeRoom();
    mocks.resolveJoinRoom.mockReturnValue(() => room);

    const resultPromise = bootstrapLiveSession(capability(), { timeoutMs: 1000 });
    await vi.waitFor(() => expect(mocks.initDeployConfig).toHaveBeenCalledOnce());
    expect(mocks.resolveJoinRoom).not.toHaveBeenCalled();

    resolveConfig();
    await vi.waitFor(() => expect(mocks.resolveJoinRoom).toHaveBeenCalledOnce());
    await endLiveSession();
    await expect(resultPromise).resolves.toMatchObject({ ok: false, reason: 'ended' });
  });

  it('reports relay readiness failure before exposing a usable session', async () => {
    const { room } = fakeRoom();
    mocks.resolveJoinRoom.mockReturnValue(() => room);
    diagnosticBuffer.clear();
    mocks.waitForCollabRoomReady.mockRejectedValue(new Error('CANARY_RELAY_ROOM'));
    const started = vi.spyOn(milestones, 'sessionStarted');

    const result = await bootstrapLiveSession(capability(), { timeoutMs: 1000 });

    expect(result).toMatchObject({ ok: false, reason: 'network-blocked' });
    expect(room.leave).toHaveBeenCalledOnce();
    expect(started).not.toHaveBeenCalled();
    expect(diagnosticBuffer.snapshot()).toEqual([
      { tSec: expect.any(Number), event: 'connect_failed', fields: { reason: 'network' } },
    ]);
  });

  it('settles simultaneous bootstrap callers instead of orphaning the first promise', async () => {
    const { room } = fakeRoom();
    mocks.resolveJoinRoom.mockReturnValue(() => room);

    const first = bootstrapLiveSession(capability(), { timeoutMs: 5 });
    const second = bootstrapLiveSession(capability(), { timeoutMs: 5 });
    const results = await Promise.all([first, second]);

    expect(results[0]).toMatchObject({ ok: false, reason: 'ended' });
    expect(results[1]).toMatchObject({ ok: false, reason: 'no-ready-peer' });
    expect(mocks.resolveJoinRoom).toHaveBeenCalledTimes(1);
  });

  it('buffers pre-snapshot operations from multiple peers and persists handoff updates', async () => {
    const { room, actions } = fakeRoom();
    const remote = scenario();
    mocks.resolveJoinRoom.mockReturnValue(() => room);
    mocks.inspectImport.mockReturnValue({ ok: true, scenario: remote });
    mocks.saveScenario.mockImplementation((value: Scenario) => ({
      persisted: true,
      scenario: value,
    }));

    const resultPromise = bootstrapLiveSession(capability(), { timeoutMs: 1000 });
    await vi.waitFor(() => {
      expect(actions.get('op')?.onMessage).toBeTypeOf('function');
      expect(actions.get('snapshot')?.onMessage).toBeTypeOf('function');
    });

    actions.get('op')!.onMessage!(remoteTitleOp('peer-a-local-id', 'actor-a', 'From A'), {
      peerId: 'peer-a',
    });
    actions.get('op')!.onMessage!(remoteTitleOp('peer-b-local-id', 'actor-b', 'From B'), {
      peerId: 'peer-b',
    });
    expect(get(currentScenario)).toBeNull();

    actions.get('snapshot')!.onMessage!(
      { v: PROTOCOL_VERSION, scenarioJson: JSON.stringify(remote) },
      { peerId: 'peer-a' }
    );
    expect(get(currentScenario)?.nodes[0].data.title).toBe('From B');

    // This models an operation queued immediately after snapshot delivery but
    // before the receiver's navigation continuation runs.
    actions.get('op')!.onMessage!(
      remoteTitleOp('peer-b-local-id', 'actor-b', 'Handoff latest', 2),
      { peerId: 'peer-b' }
    );
    const result = await resultPromise;

    expect(result).toEqual({ ok: true, scenarioId: 'remote-scenario' });
    expect(get(currentScenario)?.nodes[0].data.title).toBe('Handoff latest');
    expect(mocks.saveScenario).toHaveBeenCalledTimes(2);
    expect((mocks.saveScenario.mock.calls.at(-1)?.[0] as Scenario).nodes[0].data.title).toBe(
      'Handoff latest'
    );
  });

  it('cannot let a superseded async room entry replace the newer attempt', async () => {
    let resolveFirst!: (value: { roomId: string; password: string; relayKey: string }) => void;
    const firstCredentials = new Promise<{ roomId: string; password: string; relayKey: string }>(
      (resolve) => (resolveFirst = resolve)
    );
    const { room } = fakeRoom();
    mocks.deriveRoomCredentials
      .mockImplementationOnce(() => firstCredentials)
      .mockResolvedValueOnce({ roomId: 'new-room', password: 'new-password', relayKey: 'new-key' });
    mocks.resolveJoinRoom.mockReturnValue(() => room);

    const first = bootstrapLiveSession(capability(), { timeoutMs: 10_000 });
    await vi.waitFor(() => expect(mocks.deriveRoomCredentials).toHaveBeenCalledTimes(1));
    const second = bootstrapLiveSession(capability(), { timeoutMs: 10_000 });
    await vi.waitFor(() => expect(mocks.resolveJoinRoom).toHaveBeenCalledTimes(1));

    resolveFirst({ roomId: 'old-room', password: 'old-password', relayKey: 'old-key' });
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.resolveJoinRoom).toHaveBeenCalledTimes(1);

    await endLiveSession();
    await expect(first).resolves.toMatchObject({ ok: false, reason: 'ended' });
    await expect(second).resolves.toMatchObject({ ok: false, reason: 'ended' });
  });
});

describe('live Scene-title undo transport', () => {
  const localScenarioId = '22222222-2222-4222-8222-222222222222';

  async function startConnected() {
    const fake = fakeRoom({ peer: {} });
    mocks.resolveJoinRoom.mockReturnValue(() => fake.room);
    currentScenario.set(scenario(localScenarioId));
    clearHistory();
    await startLiveSession(capability());
    return fake;
  }

  it('sends a local undo compensation through the op action exactly once', async () => {
    const { actions } = await startConnected();
    const opAction = actions.get('op')!;

    updateNodeData('start', { title: 'Renamed' });
    await vi.waitFor(() => expect(opAction.send).toHaveBeenCalledTimes(1));
    const original = (opAction.send.mock.calls[0][0] as { op: NodeUpdateOperation }).op;

    undo();
    await vi.waitFor(() => expect(opAction.send).toHaveBeenCalledTimes(2));

    const compensation = (opAction.send.mock.calls[1][0] as { op: NodeUpdateOperation }).op;
    expect(compensation.id).not.toBe(original.id);
    expect(compensation.payload.updates).toEqual({ data: { title: 'Start' } });
    expect(compensation.inverse.previousState).toEqual({ data: { title: 'Renamed' } });
    expect(
      opAction.send.mock.calls.filter((call) => call[0] === opAction.send.mock.calls[1][0])
    ).toHaveLength(1);
  });

  it('does not rebroadcast a received undo compensation', async () => {
    const { actions } = await startConnected();
    const opAction = actions.get('op')!;
    opAction.send.mockClear();

    await opAction.onMessage!(remoteTitleOp(localScenarioId, 'remote-actor', 'Remote undo'), {
      peerId: 'peer',
    });

    expect(get(currentScenario)?.nodes[0].data.title).toBe('Remote undo');
    expect(opAction.send).not.toHaveBeenCalled();
  });

  it('drops an echoed compensation carrying this actorId', async () => {
    const { actions } = await startConnected();
    const opAction = actions.get('op')!;
    opAction.send.mockClear();

    await opAction.onMessage!(remoteTitleOp(localScenarioId, getActorId(), 'Echoed'), {
      peerId: 'relay-echo',
    });

    expect(get(currentScenario)?.nodes[0].data.title).toBe('Start');
    expect(opAction.send).not.toHaveBeenCalled();
  });

  it('buffers a local undo compensation while reconnecting and replays it after the snapshot', async () => {
    const started = vi.spyOn(milestones, 'sessionStarted');
    const first = fakeRoom({ peer: {} });
    const second = fakeRoom({ peer: {} });
    let releaseReplacementRoom!: () => void;
    mocks.waitForCollabRoomReady
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(
        () => new Promise<void>((resolve) => (releaseReplacementRoom = resolve))
      );
    mocks.resolveJoinRoom
      .mockReturnValueOnce(() => first.room)
      .mockReturnValueOnce(() => second.room);
    mocks.saveScenario.mockImplementation((value: Scenario) => ({
      persisted: true,
      scenario: value,
    }));
    currentScenario.set(scenario(localScenarioId));
    clearHistory();
    await startLiveSession(capability());

    updateNodeData('start', { title: 'Renamed' });
    await vi.waitFor(() => expect(first.actions.get('op')!.send).toHaveBeenCalledTimes(1));

    window.dispatchEvent(new Event('offline'));
    expect(get(liveSessionStatus)).toBe('reconnecting');
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(mocks.waitForCollabRoomReady).toHaveBeenCalledTimes(2));

    // Traverse while the old room is gone and the replacement room is still
    // awaiting readiness. The session-level listener must remain subscribed.
    undo();
    expect(get(currentScenario)?.nodes[0].data.title).toBe('Start');
    expect(first.actions.get('op')!.send).toHaveBeenCalledTimes(1);
    releaseReplacementRoom();

    const peerSnapshot = scenario(localScenarioId);
    peerSnapshot.nodes[0].data.title = 'Renamed';
    mocks.inspectImport.mockReturnValue({ ok: true, scenario: peerSnapshot });
    await vi.waitFor(() =>
      expect(second.actions.get('snapshot')?.onMessage).toBeTypeOf('function')
    );

    expect(started.mock.calls).toEqual([['collaborative']]);
    await second.actions.get('snapshot')!.onMessage!(
      { v: PROTOCOL_VERSION, scenarioJson: JSON.stringify(peerSnapshot) },
      { peerId: 'peer' }
    );

    await vi.waitFor(() => expect(second.actions.get('op')!.send).toHaveBeenCalled());
    const replayed = second.actions
      .get('op')!
      .send.mock.calls.map((call) => (call[0] as { op: NodeUpdateOperation }).op);
    const compensations = replayed.filter((op) => op.payload.updates.data?.title === 'Start');
    expect(compensations).toHaveLength(1);
    expect(get(currentScenario)?.nodes[0].data.title).toBe('Start');
    expect(mocks.inspectImport).toHaveBeenCalledWith(
      JSON.stringify(peerSnapshot),
      'received via a live collaboration session',
      { appOwnedScenarioId: localScenarioId }
    );
  });

  it('fails honestly when the reconnect local-operation queue reaches its bound', async () => {
    await startConnected();
    window.dispatchEvent(new Event('offline'));

    for (let i = 0; i < MAX_RECONNECT_BUFFERED_LOCAL_OPS; i += 1) {
      updateNodeData('start', { title: `Queued ${i}` });
    }
    undo();

    expect(get(liveSessionStatus)).toBe('error');
    expect(get(liveSessionError)).toBe(
      'Too many local changes accumulated while reconnecting. Rejoin before continuing.'
    );
  });
});
