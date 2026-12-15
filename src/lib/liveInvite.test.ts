import { describe, expect, it } from 'vitest';
import {
  buildLiveInvite,
  LIVE_CAPABILITY_BYTES,
  LIVE_CAPABILITY_CHARS,
  parseLiveCapability,
} from './liveInvite';
import { base64ToArrayBuffer } from './crypto';

describe('compact live invitations', () => {
  it('builds a short, canonical 256-bit room capability', () => {
    const built = buildLiveInvite('https://cynar.io/', 'live');

    expect(built.url).toBe(`https://cynar.io/live#${built.capability}`);
    expect(built.fragment).toBe(built.capability);
    expect(built.capability).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(built.capability).toHaveLength(LIVE_CAPABILITY_CHARS);
    expect(base64ToArrayBuffer(built.capability).byteLength).toBe(LIVE_CAPABILITY_BYTES);
  });

  it('generates a fresh capability for each session', () => {
    expect(buildLiveInvite('https://cynar.io').capability).not.toBe(
      buildLiveInvite('https://cynar.io').capability
    );
  });

  it('parses the raw fragment or location.hash form', () => {
    const { capability } = buildLiveInvite('https://cynar.io');

    expect(parseLiveCapability(capability)).toEqual({ ok: true, capability });
    expect(parseLiveCapability(`#${capability}`)).toEqual({ ok: true, capability });
  });

  it.each([
    '',
    '#',
    'A'.repeat(LIVE_CAPABILITY_CHARS - 1),
    'A'.repeat(LIVE_CAPABILITY_CHARS + 1),
    `${'A'.repeat(LIVE_CAPABILITY_CHARS - 1)}=`,
    `${'A'.repeat(LIVE_CAPABILITY_CHARS - 1)}.`,
    `${'A'.repeat(LIVE_CAPABILITY_CHARS)} `,
    ` ${'A'.repeat(LIVE_CAPABILITY_CHARS)}`,
    `%${'A'.repeat(LIVE_CAPABILITY_CHARS - 1)}`,
  ])('fails closed on malformed capability %j', (fragment) => {
    const result = parseLiveCapability(fragment);
    expect(result.ok).toBe(false);
  });

  it('rejects a non-canonical final base64url character', () => {
    const { capability } = buildLiveInvite('https://cynar.io');
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const finalIndex = alphabet.indexOf(capability.at(-1)!);
    const nonCanonicalFinal = alphabet[(finalIndex + 1) % alphabet.length];
    const altered = capability.slice(0, -1) + nonCanonicalFinal;

    const result = parseLiveCapability(altered);
    if (
      altered === capability ||
      base64ToArrayBuffer(altered).byteLength !== LIVE_CAPABILITY_BYTES
    ) {
      throw new Error('test fixture did not preserve decoded length');
    }
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected malformed capability');
    expect(result.reason).toBe('malformed');
  });
});
