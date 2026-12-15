// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUDIENCE_LIMITS as L, type AudienceView } from './types';
import {
  base64url,
  concatBytes,
  decodeHeader,
  decodeHostTuple,
  decodeRequest,
  encodeHeader,
  encodeHostTuple,
  encodeRequest,
  makeAudienceInvite,
  parseAudienceInvite,
  buildAudienceInviteUrl,
  packetIv,
  tupleToView,
  validateAudienceView,
  viewToTuple,
} from './codec';
import {
  openAudienceTransport,
  AUDIENCE_WRAPPER_MAX,
  decodeAudienceTransportPacket,
  encodeAudienceTransportPacket,
} from './transport';
const bytes = (n: number, start = 0) => Uint8Array.from({ length: n }, (_, i) => i + start);
const publicKey = new Uint8Array(65);
publicKey[0] = 4;
const parts = { session: bytes(16), epoch: bytes(16, 16), capability: bytes(32), publicKey };
const decision: AudienceView = {
  version: 1,
  kind: 'decision',
  sceneTitle: 'Current Scene',
  bodyHtml: '<p>Visible body</p>',
  choices: [{ label: 'Choice', availability: 'unavailable' }],
};
describe('audience canonical codec', () => {
  it('admits only exact canonical invite bytes and a fragment-only route', () => {
    const invite = makeAudienceInvite(parts);
    expect(invite).toHaveLength(180);
    expect(parseAudienceInvite(`#${invite}`)).toBe(invite);
    expect(buildAudienceInviteUrl('https://example.test', invite)).toBe(
      `https://example.test/audience#${invite}`
    );
    for (const bad of [
      invite + '=',
      invite + '.extra',
      invite.replace('a1.', 'a2.'),
      invite.slice(1),
      'a1.' + 'x'.repeat(1000),
    ])
      expect(parseAudienceInvite(bad)).toBeNull();
    expect(() => buildAudienceInviteUrl('https://example.test/other', invite)).toThrow();
  });
  it('pins binary header ordering, full-width counters and IV', () => {
    const header = encodeHeader({
      role: 0,
      session: parts.session,
      epoch: parts.epoch,
      sender: bytes(16, 32),
      counter: 1n,
    });
    expect(Array.from(packetIv(header))).toEqual([...new Array(11).fill(0), 1]);
    expect(Array.from(header.subarray(0, 5))).toEqual([67, 89, 65, 49, 0]);
    expect(decodeHeader(concatBytes(header, new Uint8Array(16)))?.counter).toBe(1n);
    const max = (1n << 64n) - 1n;
    expect(
      decodeHeader(
        concatBytes(
          encodeHeader({
            role: 1,
            session: parts.session,
            epoch: parts.epoch,
            sender: bytes(16),
            counter: max,
          }),
          new Uint8Array(16)
        )
      )?.counter
    ).toBe(max);
    expect(() =>
      encodeHeader({
        role: 1,
        session: parts.session,
        epoch: parts.epoch,
        sender: bytes(16),
        counter: max + 1n,
      })
    ).toThrow();
  });
  it('preserves full current strings rather than old projection limits', () => {
    const full = {
      ...decision,
      sceneTitle: 's'.repeat(3_000),
      choices: [{ label: 'l'.repeat(5_000), availability: 'available' as const }],
    };
    expect(validateAudienceView(full)).toEqual(full);
    expect(tupleToView(viewToTuple(decision))).toEqual(decision);
    expect(validateAudienceView({ ...decision, notes: 'FORBIDDEN_NOTES' })).toBeNull();
    expect(
      validateAudienceView({
        version: 1,
        kind: 'unavailable',
        reason: 'unsupported',
        sceneTitle: 'FORBIDDEN_TITLE',
      })
    ).toBeNull();
  });
  it('refuses oversize, unexpected fields, noncanonical JSON and deeply nested input', () => {
    expect(
      validateAudienceView({ ...decision, sceneTitle: 'x'.repeat(L.titleBytes + 1) })
    ).toBeNull();
    expect(
      validateAudienceView({ ...decision, bodyHtml: '<p>' + 'x'.repeat(L.viewBytes) + '</p>' })
    ).toBeNull();
    const nonce = base64url(bytes(32));
    expect(decodeRequest(encodeRequest(['challenge', nonce, 'host-peer']))).toEqual([
      'challenge',
      nonce,
      'host-peer',
    ]);
    expect(
      decodeRequest(new TextEncoder().encode(`[ "challenge","${nonce}","host-peer"]`))
    ).toBeNull();
    expect(
      decodeHostTuple(new TextEncoder().encode('['.repeat(1000) + ']'.repeat(1000)))
    ).toBeNull();
    expect(() =>
      encodeHostTuple([
        'proof',
        'host',
        'viewer',
        base64url(bytes(16)),
        nonce,
        '00',
        ['unavailable', 'pending'],
      ])
    ).toThrow();
  });
  it('round-trips max-size packets through the JSON relay string representation', () => {
    const packet = new Uint8Array(L.packetBytes);
    packet.set(
      encodeHeader({
        role: 1,
        session: parts.session,
        epoch: parts.epoch,
        sender: bytes(16),
        counter: 1n,
      })
    );
    const wrapper = encodeAudienceTransportPacket(packet);
    expect(wrapper).toHaveLength(AUDIENCE_WRAPPER_MAX);
    const relayJson = JSON.parse(JSON.stringify({ a: 'cynario-aud-v1', d: wrapper }));
    expect(decodeAudienceTransportPacket(relayJson.d)).toEqual(packet);
    expect(decodeAudienceTransportPacket(wrapper + '=')).toBeNull();
    const spy = vi.spyOn(globalThis, 'atob');
    expect(decodeAudienceTransportPacket('a1.' + 'A'.repeat(AUDIENCE_WRAPPER_MAX))).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

const transportFixture = vi.hoisted(() => ({
  room: null as unknown,
  ready: vi.fn(),
  join: vi.fn(),
}));
vi.mock('@/lib/deployConfig', () => ({ initDeployConfig: vi.fn(async () => {}) }));
vi.mock('@/lib/p2p/collabTransport', () => ({
  resolveJoinRoom: () => transportFixture.join,
  buildCollabRoomConfig: () => ({ appId: 'cynario-audience-v1' }),
  waitForCollabRoomReady: transportFixture.ready,
  describeCollabTransport: () => ({ path: 'relay', rung: 'cynario-relay', sealing: 'app-aes-gcm' }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe('audience adapter allocated-room cleanup', () => {
  it.each(['action', 'message', 'join', 'leave', 'peers', 'ready'] as const)(
    'leaves once after %s setup throws without opening another room',
    async (failure) => {
      vi.stubGlobal('crypto', webcrypto);
      const action = { onMessage: null as unknown, send: vi.fn(async () => {}) };
      const room = {
        makeAction: vi.fn(() => action),
        onPeerJoin: null as unknown,
        onPeerLeave: null as unknown,
        getPeers: vi.fn(() => ({})),
        leave: vi.fn(async () => {}),
      };
      transportFixture.join.mockReset().mockReturnValue(room);
      transportFixture.ready.mockReset().mockResolvedValue(undefined);
      if (failure === 'action')
        room.makeAction.mockImplementation(() => {
          throw new Error('fixture setup');
        });
      if (failure === 'message')
        Object.defineProperty(action, 'onMessage', {
          get() {
            throw new Error('fixture getter');
          },
          set() {
            throw new Error('fixture setter');
          },
        });
      if (failure === 'join')
        Object.defineProperty(room, 'onPeerJoin', {
          get() {
            throw new Error('fixture getter');
          },
          set() {
            throw new Error('fixture setter');
          },
        });
      if (failure === 'leave')
        Object.defineProperty(room, 'onPeerLeave', {
          get() {
            throw new Error('fixture getter');
          },
          set() {
            throw new Error('fixture setter');
          },
        });
      if (failure === 'peers')
        room.getPeers.mockImplementation(() => {
          throw new Error('fixture peers');
        });
      if (failure === 'ready')
        transportFixture.ready.mockRejectedValue(new Error('fixture readiness'));
      const callbacks = { message: vi.fn(), joined: vi.fn(), left: vi.fn(), failed: vi.fn() };
      await expect(openAudienceTransport(parts, callbacks, () => true)).rejects.toThrow(
        'connection-failed'
      );
      expect(room.leave).toHaveBeenCalledTimes(1);
      expect(transportFixture.join).toHaveBeenCalledTimes(1);
      if (failure !== 'message') expect(action.onMessage).toBeNull();
      if (failure !== 'join') expect(room.onPeerJoin).toBeNull();
      if (failure !== 'leave') expect(room.onPeerLeave).toBeNull();
      expect(callbacks.joined).not.toHaveBeenCalled();
    }
  );
});
