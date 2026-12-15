/**
 * collabTransport — the self-host relay wiring between `deployConfig.ts`'s
 * `collab` field and Trystero's actual `joinRoom` call. Asserts the
 * precedence rule stated in the module header: no config → byte-identical
 * public defaults; `trackerUrls` → strategy switch + full replacement;
 * `turn` → additive `turnConfig`, independent of the strategy choice.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { joinRoom as joinRoomPublicDefault } from 'trystero';
import { joinRoom as joinRoomSelfHostedTracker } from '@trystero-p2p/torrent';
import type { Room } from 'trystero';
import { resolveJoinRoom, buildCollabRoomConfig, waitForCollabRoomReady } from './collabTransport';
import { __setDeployConfigForTest, __resetDeployConfigForTest } from '@/lib/deployConfig';

afterEach(() => {
  __resetDeployConfigForTest();
});

describe('resolveJoinRoom', () => {
  it("no deploy config → the public Nostr joinRoom (today's behavior, unchanged)", () => {
    expect(resolveJoinRoom()).toBe(joinRoomPublicDefault);
  });

  it('deploy config with no collab field → still the public joinRoom', () => {
    __setDeployConfigForTest({ defaults: { officialSourceEnabled: true } });
    expect(resolveJoinRoom()).toBe(joinRoomPublicDefault);
  });

  it('collab.trackerUrls present → the self-hosted-tracker joinRoom', () => {
    __setDeployConfigForTest({ collab: { trackerUrls: ['ws://localhost:8000'] } });
    expect(resolveJoinRoom()).toBe(joinRoomSelfHostedTracker);
  });

  it('collab.trackerUrls empty array → falls back to the public joinRoom', () => {
    __setDeployConfigForTest({ collab: { trackerUrls: [] } });
    expect(resolveJoinRoom()).toBe(joinRoomPublicDefault);
  });

  it('collab.turn alone (no trackerUrls) → still the public joinRoom (TURN is additive, not a strategy switch)', () => {
    __setDeployConfigForTest({
      collab: { turn: { urls: ['turn:localhost:3478'], username: 'a', credential: 'b' } },
    });
    expect(resolveJoinRoom()).toBe(joinRoomPublicDefault);
  });
});

describe('waitForCollabRoomReady', () => {
  it('returns immediately for Trystero rooms without a readiness seam', async () => {
    await expect(waitForCollabRoomReady({} as unknown as Room)).resolves.toBeUndefined();
  });

  it('waits for a relay room to open', async () => {
    let resolveReady!: () => void;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const waiting = waitForCollabRoomReady({ __cynarioReady: ready } as unknown as Room);
    let settled = false;
    void waiting.then(() => {
      settled = true;
    });

    await Promise.resolve();
    expect(settled).toBe(false);
    resolveReady();
    await expect(waiting).resolves.toBeUndefined();
  });

  it('surfaces relay connection failure and startup timeout', async () => {
    const failed = Promise.reject(new Error('relay connection failed'));
    await expect(
      waitForCollabRoomReady({ __cynarioReady: failed } as unknown as Room)
    ).rejects.toThrow('relay connection failed');

    await expect(
      waitForCollabRoomReady({ __cynarioReady: new Promise(() => undefined) } as unknown as Room, 1)
    ).rejects.toThrow('relay startup timed out');
  });
});

describe('buildCollabRoomConfig', () => {
  it('no deploy config → exactly { appId, password }, nothing else', () => {
    expect(buildCollabRoomConfig('app-1', 'pw-1')).toEqual({ appId: 'app-1', password: 'pw-1' });
  });

  it('trackerUrls → relayConfig.urls carries them, replacing (not appending to) defaults', () => {
    __setDeployConfigForTest({
      collab: { trackerUrls: ['ws://localhost:8000', 'wss://tracker.acme.example'] },
    });
    const config = buildCollabRoomConfig('app-1', 'pw-1');
    expect(config.relayConfig).toEqual({
      urls: ['ws://localhost:8000', 'wss://tracker.acme.example'],
    });
    expect(config.turnConfig).toBeUndefined();
  });

  it('turn → turnConfig is a single-entry array carrying urls/username/credential', () => {
    __setDeployConfigForTest({
      collab: {
        turn: { urls: ['turn:localhost:3478'], username: 'cynario', credential: 'secret' },
      },
    });
    const config = buildCollabRoomConfig('app-1', 'pw-1');
    expect(config.turnConfig).toEqual([
      { urls: ['turn:localhost:3478'], username: 'cynario', credential: 'secret' },
    ]);
    expect(config.relayConfig).toBeUndefined();
  });

  it('turn without username/credential omits those keys rather than sending undefined', () => {
    __setDeployConfigForTest({ collab: { turn: { urls: ['turn:localhost:3478'] } } });
    const config = buildCollabRoomConfig('app-1', 'pw-1');
    expect(config.turnConfig).toEqual([{ urls: ['turn:localhost:3478'] }]);
  });

  it('trackerUrls + turn together → both apply independently', () => {
    __setDeployConfigForTest({
      collab: {
        trackerUrls: ['ws://localhost:8000'],
        turn: { urls: ['turn:localhost:3478'], username: 'cynario', credential: 'secret' },
      },
    });
    const config = buildCollabRoomConfig('app-1', 'pw-1');
    expect(config.relayConfig).toEqual({ urls: ['ws://localhost:8000'] });
    expect(config.turnConfig).toEqual([
      { urls: ['turn:localhost:3478'], username: 'cynario', credential: 'secret' },
    ]);
  });

  it('no testOnlyIceTransportPolicy → no rtcConfig at all (the default, everywhere but test-rig)', () => {
    __setDeployConfigForTest({
      collab: { turn: { urls: ['turn:localhost:3478'] } },
    });
    const config = buildCollabRoomConfig('app-1', 'pw-1');
    expect(config.rtcConfig).toBeUndefined();
  });

  it("testOnlyIceTransportPolicy: 'relay' → rtcConfig.iceTransportPolicy is 'relay', turnConfig untouched", () => {
    __setDeployConfigForTest({
      collab: {
        turn: { urls: ['turn:localhost:3478'], username: 'cynario', credential: 'secret' },
        testOnlyIceTransportPolicy: 'relay',
      },
    });
    const config = buildCollabRoomConfig('app-1', 'pw-1');
    expect(config.rtcConfig).toEqual({ iceTransportPolicy: 'relay' });
    expect(config.turnConfig).toEqual([
      { urls: ['turn:localhost:3478'], username: 'cynario', credential: 'secret' },
    ]);
  });
});
