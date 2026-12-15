import { describe, it, expect } from 'vitest';
import { deriveRoomCredentials } from './roomDerivation';
import { buildHandoffInvite, buildLiveInvite } from '@/lib/liveInvite';

function freshCapability(): string {
  return buildLiveInvite('https://cynar.io').capability;
}

describe('deriveRoomCredentials — HKDF room-id/password derivation (pure)', () => {
  it.each([
    ['live', 'handoff', buildLiveInvite],
    ['handoff', 'live', buildHandoffInvite],
  ] as const)(
    'a %s invite cannot address its room through the %s scope',
    async (source, wrong, build) => {
      const { capability } = build('https://cynar.io');
      const original = await deriveRoomCredentials(capability, source);
      const replay = await deriveRoomCredentials(capability, wrong);
      expect(replay.roomId).not.toBe(original.roomId);
      expect(replay.password).not.toBe(original.password);
      expect(replay.relayKey).not.toBe(original.relayKey);
      expect(await deriveRoomCredentials(capability)).toEqual(
        await deriveRoomCredentials(capability, 'live')
      );
    }
  );

  it('is deterministic: the same live capability always derives the same credentials', async () => {
    const capability = freshCapability();
    const a = await deriveRoomCredentials(capability);
    const b = await deriveRoomCredentials(capability);
    expect(a.roomId).toBe(b.roomId);
    expect(a.password).toBe(b.password);
    expect(a.relayKey).toBe(b.relayKey);
  });

  it('derives different credentials for different live capabilities', async () => {
    const capabilityA = freshCapability();
    const capabilityB = freshCapability();
    const credsA = await deriveRoomCredentials(capabilityA);
    const credsB = await deriveRoomCredentials(capabilityB);
    expect(credsA.roomId).not.toBe(credsB.roomId);
    expect(credsA.password).not.toBe(credsB.password);
    expect(credsA.relayKey).not.toBe(credsB.relayKey);
  });

  it('roomId, password, and relayKey are independent (not substrings/prefixes of each other or the capability)', async () => {
    const capability = freshCapability();
    const { roomId, password, relayKey } = await deriveRoomCredentials(capability);
    expect(roomId).not.toBe(password);
    expect(roomId).not.toBe(relayKey);
    expect(password).not.toBe(relayKey);
    expect(password.includes(roomId)).toBe(false);
    expect(relayKey.includes(roomId)).toBe(false);
    expect(relayKey.includes(password)).toBe(false);
    expect(capability.includes(roomId)).toBe(false);
    expect(capability.includes(password)).toBe(false);
    expect(capability.includes(relayKey)).toBe(false);
  });

  it('relayKey is 256 bits of base64url — never handed to the relay, only imported locally', async () => {
    const capability = freshCapability();
    const { relayKey } = await deriveRoomCredentials(capability);
    // base64url alphabet only (no +, /, or padding) — matches arrayBufferToBase64's encoding.
    expect(relayKey).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(relayKey.length).toBeGreaterThanOrEqual(40); // 256 bits ≈ 43 base64url chars
  });

  it('roomId is high-entropy hex (128 bits = 32 hex chars) — unguessable, per the threat model', async () => {
    const capability = freshCapability();
    const { roomId } = await deriveRoomCredentials(capability);
    expect(roomId).toMatch(/^[0-9a-f]{32}$/);
  });

  it('never derives a room id that looks like the raw capability (no accidental passthrough)', async () => {
    const capability = freshCapability();
    const { roomId } = await deriveRoomCredentials(capability);
    expect(roomId).not.toBe(capability);
  });
});
