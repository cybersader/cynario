// @vitest-environment node
/**
 * relayTransport trust rule: `welcome`, `join` and `leave` come from the relay
 * itself and never carry `from`. A copy that carries `from` was forwarded from
 * a peer, so the client must ignore it, whatever the relay does. Driven with a
 * scripted socket so the forged frames reach the client even though both real
 * relays now refuse to forward them (that half is in relays/room-relay/conformance.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HEARTBEAT_FRAME,
  RELAY_HEARTBEAT_INTERVAL_MS,
  createRelayJoinRoom,
} from './relayTransport';
import { arrayBufferToBase64 } from '@/lib/crypto';

class ScriptedSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static last: ScriptedSocket | null = null;
  readyState = ScriptedSocket.CONNECTING;
  sent: string[] = [];
  constructor(public url: string) {
    super();
    ScriptedSocket.last = this;
  }
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.readyState = ScriptedSocket.CLOSED;
    this.dispatchEvent(new Event('close'));
  }
  open() {
    this.readyState = ScriptedSocket.OPEN;
    this.dispatchEvent(new Event('open'));
  }
  receive(frame: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(frame) }));
  }
}

const key = arrayBufferToBase64(new Uint8Array(32).fill(7).buffer);

async function joined() {
  const room = createRelayJoinRoom({ relayUrl: 'ws://relay.test', relayKeyB64: key })(
    { appId: 'trust-test' },
    'r'.repeat(32)
  );
  const joins: string[] = [];
  const leaves: string[] = [];
  room.onPeerJoin = (p) => joins.push(p);
  room.onPeerLeave = (p) => leaves.push(p);
  await vi.waitFor(() => expect(ScriptedSocket.last).not.toBeNull());
  const socket = ScriptedSocket.last!;
  socket.open();
  return { room, socket, joins, leaves };
}

beforeEach(() => {
  ScriptedSocket.last = null;
  vi.stubGlobal('WebSocket', ScriptedSocket);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('relayTransport ignores forged membership frames', () => {
  it('acts on relay frames (no `from`) and ignores the same frames when they carry `from`', async () => {
    const { room, socket, joins, leaves } = await joined();
    socket.receive({ type: 'welcome', peerId: 'me', peers: ['facilitator'] });
    expect(joins).toEqual(['facilitator']);

    socket.receive({ type: 'leave', peerId: 'facilitator', from: 'attacker' });
    socket.receive({ type: 'join', peerId: 'phantom', from: 'attacker' });
    socket.receive({ type: 'welcome', peerId: 'x', peers: ['ghost1', 'ghost2'], from: 'attacker' });
    expect(joins).toEqual(['facilitator']);
    expect(leaves).toEqual([]);
    expect(Object.keys(room.getPeers())).toEqual(['facilitator']);

    socket.receive({ type: 'join', peerId: 'second' });
    socket.receive({ type: 'leave', peerId: 'facilitator' });
    expect(joins).toEqual(['facilitator', 'second']);
    expect(leaves).toEqual(['facilitator']);
    await room.leave();
  });

  it('sends one heartbeat on open, then the exact text on an interval, and stops after leave', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { room, socket } = await joined();
    // The first frame primes a hibernated relay socket so a server-initiated close completes.
    expect(socket.sent.filter((t) => t === HEARTBEAT_FRAME)).toHaveLength(1);
    vi.advanceTimersByTime(RELAY_HEARTBEAT_INTERVAL_MS * 2);
    expect(socket.sent.filter((t) => t === HEARTBEAT_FRAME)).toHaveLength(3);
    await room.leave();
    vi.advanceTimersByTime(RELAY_HEARTBEAT_INTERVAL_MS * 2);
    expect(socket.sent.filter((t) => t === HEARTBEAT_FRAME)).toHaveLength(3);
  });
});
