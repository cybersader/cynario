// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { base64url, concatBytes, utf8 } from './codec';
import {
  createAudienceAuthority,
  deriveAudienceBits,
  importAudienceVerificationKey,
  openAudienceHostPacket,
  openAudienceRequest,
  sealAudienceHostPacket,
  sealAudienceRequest,
} from './crypto';
const platform = webcrypto as unknown as Crypto;
const bytes = (n: number, start = 0) => Uint8Array.from({ length: n }, (_, i) => i + start);
const hex = (value: string) => Uint8Array.from(value.match(/../gu) ?? [], (v) => parseInt(v, 16));
const toHex = (value: Uint8Array) =>
  Array.from(value, (n) => n.toString(16).padStart(2, '0')).join('');
const publicKey = hex(
  '046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5'
);
const parts = { session: bytes(16), epoch: bytes(16, 16), capability: bytes(32), publicKey };
const sender = bytes(16, 32),
  challenge = base64url(bytes(32, 64));
// Fixed fixtures produced independently with Node HKDF/AES and P1363 ECDSA.
const REQUEST =
  '4359413100000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f0000000000000001777839fc714cd5b4dae93cc666223f0a8daf5c710229af35f515f971c87c6ba33ae3d550853ee50ebd675652ed0cb94ef0209f1a8f519911b6299be42bab041107f17fa2f6208e13af8888093e78f28bdca04859003315';
const HOST =
  '4359413101000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f00000000000000011d926aca8d83ed5f141937befb02c7b03b761db9336b61ad7eb3b1048eb85b225ece47a0b6b71ca143ad18897b817d3e1ba066140fb7b33f886a73a1682531997b772db0a59476dcde4e81d7607ca74451703ae0cf4e938a58b96efd2a95030e3e1b5fbe10eb4272553b332503a9216843370dad8f1df77169e4aaa1a91d4b187ef200cb6694601a74a422867dcb2a12adb29dc5ba2d8eae45f716d497f31b2c7ba17267af280b4b5ebfce800b072da4abb7ac005a3a2a23fb219204d53e6a7d9798637aa867af501a14b195752aa1d579e435ebb73ef68cdb758c6d';
describe('audience cryptographic boundaries', () => {
  it('matches independent directional HKDF and AES packet fixtures', async () => {
    const info = utf8.encode('cynario/audience/v1/aead\0');
    expect(
      toHex(
        await deriveAudienceBits(parts, concatBytes(info, new Uint8Array([0]), sender), platform)
      )
    ).toBe('84535c6c8f02019f68404582ed95393870cde85678abdf69f5f8d4f06e6a1959');
    expect(
      toHex(
        await deriveAudienceBits(parts, concatBytes(info, new Uint8Array([1]), sender), platform)
      )
    ).toBe('0c86c1fc137dadeae78a83ce7d7c55ec03e09b9f5079b8ecbabdaf2c9d403151');
    expect(
      toHex(
        await sealAudienceRequest(
          parts,
          sender,
          1n,
          ['challenge', challenge, 'host-peer'],
          platform
        )
      )
    ).toBe(REQUEST);
    expect((await openAudienceRequest(parts, hex(REQUEST), platform))?.value).toEqual([
      'challenge',
      challenge,
      'host-peer',
    ]);
  });
  it('verifies a fixed independently signed/encrypted facilitator proof', async () => {
    const key = await importAudienceVerificationKey(parts, platform);
    expect((await openAudienceHostPacket(parts, key, hex(HOST), platform))?.value).toEqual([
      'proof',
      'host-peer',
      'viewer-peer',
      base64url(sender),
      challenge,
      '0',
      ['unavailable', 'pending'],
    ]);
  });
  it('keeps signing authority non-exportable and rejects an invited member signing substitute', async () => {
    const host = await createAudienceAuthority(platform),
      attacker = await createAudienceAuthority(platform);
    expect(host.privateKey.extractable).toBe(false);
    await expect(platform.subtle.exportKey('jwk', host.privateKey)).rejects.toThrow();
    const key = await importAudienceVerificationKey(host.parts, platform);
    const tuple = [
      'proof',
      'host-peer',
      'viewer-peer',
      base64url(sender),
      challenge,
      '1',
      ['unavailable', 'pending'],
    ] as const;
    const forged = await sealAudienceHostPacket(
      host.parts,
      attacker.privateKey,
      host.sender,
      1n,
      tuple,
      platform
    );
    expect(await openAudienceHostPacket(host.parts, key, forged, platform)).toBeNull();
  });
  it('rejects wrong domain, session, epoch, ciphertext and signature tampering', async () => {
    const key = await importAudienceVerificationKey(parts, platform);
    for (const index of [4, 5, 21, 37, 60, 90, hex(HOST).length - 1]) {
      const forged = hex(HOST);
      forged[index] ^= 1;
      expect(await openAudienceHostPacket(parts, key, forged, platform)).toBeNull();
    }
    expect(await openAudienceRequest(parts, hex(HOST), platform)).toBeNull();
    expect(
      await openAudienceHostPacket({ ...parts, capability: bytes(32, 1) }, key, hex(HOST), platform)
    ).toBeNull();
  });
  it('separates honest sender instances and never reuses consecutive counter IVs', async () => {
    const request = ['challenge', challenge, 'host-peer'] as const;
    const first = await sealAudienceRequest(parts, sender, 1n, request, platform);
    const next = await sealAudienceRequest(parts, sender, 2n, request, platform);
    const reconnect = await sealAudienceRequest(parts, bytes(16, 33), 1n, request, platform);
    expect(toHex(first)).not.toBe(toHex(next));
    expect(toHex(first)).not.toBe(toHex(reconnect));
  });
  it('invalidates a queued crypto continuation before ciphertext can be handed off', async () => {
    let checks = 0;
    await expect(
      sealAudienceRequest(
        parts,
        sender,
        1n,
        ['challenge', challenge, 'host-peer'],
        platform,
        () => ++checks < 3
      )
    ).rejects.toThrow('invalidated');
    const key = await importAudienceVerificationKey(parts, platform);
    expect(await openAudienceHostPacket(parts, key, hex(HOST), platform, () => false)).toBeNull();
  });
});
