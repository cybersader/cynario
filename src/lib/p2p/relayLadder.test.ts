/**
 * Relay ladder selection: which path each deploy configuration selects, that
 * `resolveJoinRoom` follows the same decision it reports, that rung 1 is the
 * only rung reachable today, and that planned rungs fail closed.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { joinRoom as joinRoomPublicDefault } from 'trystero';
import { joinRoom as joinRoomSelfHostedTracker } from '@trystero-p2p/torrent';
import { __resetDeployConfigForTest, __setDeployConfigForTest } from '@/lib/deployConfig';
import { describeCollabTransport, resolveJoinRoom } from './collabTransport';
import {
  CYNARIO_RELAY_RUNG,
  RELAY_LADDER,
  RelayRungUnavailableError,
  loadRelayRung,
} from './relayRungs';
import { activeTransportPaths, getTransportPaths, reportTransportPath } from './transportPath';

afterEach(() => {
  __resetDeployConfigForTest();
  reportTransportPath('live', null);
  reportTransportPath('handoff', null);
  reportTransportPath('audience', null);
});

const KEY = Buffer.from(new Uint8Array(32).fill(7)).toString('base64');

describe('describeCollabTransport', () => {
  it('no deploy config: direct over public Nostr signaling', () => {
    expect(describeCollabTransport()).toEqual({
      path: 'direct',
      signaling: 'public-nostr',
      sealing: 'webrtc-dtls',
    });
    expect(resolveJoinRoom()).toBe(joinRoomPublicDefault);
  });

  it('self-hosted tracker only: direct with that signaling', () => {
    __setDeployConfigForTest({ collab: { trackerUrls: ['wss://tracker.example.org'] } });
    expect(describeCollabTransport()).toMatchObject({
      path: 'direct',
      signaling: 'self-hosted-tracker',
    });
    expect(resolveJoinRoom()).toBe(joinRoomSelfHostedTracker);
  });

  it('relayUrl configured: relay always, rung 1, sealed in the app', () => {
    __setDeployConfigForTest({ collab: { relayUrl: 'wss://relay.example.org' } });
    expect(describeCollabTransport()).toEqual({
      path: 'relay',
      rung: 'cynario-relay',
      sealing: 'app-aes-gcm',
    });
    const join = resolveJoinRoom(KEY);
    expect(join).not.toBe(joinRoomPublicDefault);
    expect(join).not.toBe(joinRoomSelfHostedTracker);
  });

  it('relayUrl wins over trackers and TURN, so a private deploy never reaches public signaling', () => {
    __setDeployConfigForTest({
      collab: {
        relayUrl: 'wss://relay.example.org',
        trackerUrls: ['wss://tracker.example.org'],
        turn: { urls: ['turn:turn.example.org'] },
      },
    });
    expect(describeCollabTransport().path).toBe('relay');
    const join = resolveJoinRoom(KEY);
    expect(join).not.toBe(joinRoomSelfHostedTracker);
    expect(join).not.toBe(joinRoomPublicDefault);
  });

  it('relay configured without a relay key fails closed', () => {
    __setDeployConfigForTest({ collab: { relayUrl: 'wss://relay.example.org' } });
    expect(() => resolveJoinRoom()).toThrow(/refusing to join without payload encryption/);
  });
});

describe('relay ladder rungs', () => {
  it("keeps the owner's order: own relay, then iroh relay, then tailcat", () => {
    expect(RELAY_LADDER.map((r) => r.id)).toEqual(['cynario-relay', 'iroh-relay', 'tailcat']);
    expect(RELAY_LADDER.map((r) => r.status)).toEqual(['available', 'planned', 'planned']);
  });

  it('rung 1 loads and is the bundled Cynario relay', async () => {
    expect(await loadRelayRung('cynario-relay')).toBe(CYNARIO_RELAY_RUNG);
  });

  it.each(['iroh-relay', 'tailcat'] as const)(
    'planned rung %s loads lazily and refuses to join',
    async (id) => {
      const rung = await loadRelayRung(id);
      expect(rung.id).toBe(id);
      expect(() => rung.createJoinRoom({ endpoint: 'x', relayKeyB64: KEY })).toThrow(
        RelayRungUnavailableError
      );
    }
  );
});

describe('transportPath reporting', () => {
  it('tracks each consumer independently and clears on leave', () => {
    const seen: unknown[] = [];
    const stop = activeTransportPaths.subscribe((v) => seen.push(v));
    reportTransportPath('live', { path: 'relay', rung: 'cynario-relay', sealing: 'app-aes-gcm' });
    reportTransportPath('audience', {
      path: 'direct',
      signaling: 'public-nostr',
      sealing: 'webrtc-dtls',
    });
    expect(Object.keys(getTransportPaths()).sort()).toEqual(['audience', 'live']);
    reportTransportPath('live', null);
    expect(get(activeTransportPaths)).toEqual({
      audience: { path: 'direct', signaling: 'public-nostr', sealing: 'webrtc-dtls' },
    });
    stop();
    expect(seen.length).toBe(4);
  });
});
