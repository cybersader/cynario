import { describe, expect, it } from 'vitest';
import { decryptRelayEnvelope, encryptRelayEnvelope, importRelayKey } from './relayCrypto';
import { arrayBufferToBase64 } from '@/lib/crypto';

function freshKeyB64(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return arrayBufferToBase64(bytes.buffer);
}

describe('relayCrypto — client-side AES-256-GCM envelope for the boring relay', () => {
  it('round-trips an arbitrary JSON value', async () => {
    const key = await importRelayKey(freshKeyB64());
    const value = { a: 'op', d: { v: 1, op: { id: 'x', type: 'node:add' } } };
    const blob = await encryptRelayEnvelope(key, value);
    const decrypted = await decryptRelayEnvelope(key, blob);
    expect(decrypted).toEqual(value);
  });

  it('round-trips a relay envelope beyond the JavaScript argument limit', async () => {
    const key = await importRelayKey(freshKeyB64());
    const value = { scenarioJson: 'a'.repeat(256 * 1024) };
    const blob = await encryptRelayEnvelope(key, value);
    expect(blob).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(await decryptRelayEnvelope(key, blob)).toEqual(value);
  });

  it('the blob is opaque — never contains the plaintext as a substring', async () => {
    const key = await importRelayKey(freshKeyB64());
    const marker = 'TOP-SECRET-PLAYBOOK-TITLE';
    const blob = await encryptRelayEnvelope(key, { title: marker });
    expect(blob).not.toContain(marker);
  });

  it('fails closed (returns null, never throws) when decrypted with the WRONG key', async () => {
    const keyA = await importRelayKey(freshKeyB64());
    const keyB = await importRelayKey(freshKeyB64());
    const blob = await encryptRelayEnvelope(keyA, { hello: 'world' });
    const result = await decryptRelayEnvelope(keyB, blob);
    expect(result).toBeNull();
  });

  it('fails closed on tampered ciphertext (AES-GCM auth tag fails)', async () => {
    const key = await importRelayKey(freshKeyB64());
    const blob = await encryptRelayEnvelope(key, { hello: 'world' });
    // Flip a character in the middle of the base64 blob (still valid base64
    // alphabet, so this exercises the AES-GCM auth failure path, not the
    // base64-decode failure path below).
    const mid = Math.floor(blob.length / 2);
    const flippedChar = blob[mid] === 'A' ? 'B' : 'A';
    const tampered = blob.slice(0, mid) + flippedChar + blob.slice(mid + 1);
    const result = await decryptRelayEnvelope(key, tampered);
    expect(result).toBeNull();
  });

  it('fails closed on malformed/truncated base64', async () => {
    const key = await importRelayKey(freshKeyB64());
    expect(await decryptRelayEnvelope(key, 'not-valid-base64-!!!')).toBeNull();
    expect(await decryptRelayEnvelope(key, 'AA')).toBeNull(); // shorter than iv+tag
    expect(await decryptRelayEnvelope(key, '')).toBeNull();
  });

  it('fails closed on an oversized blob (over MAX_RELAY_BLOB_CHARS) before ever attempting to decode it', async () => {
    const key = await importRelayKey(freshKeyB64());
    const { MAX_RELAY_BLOB_CHARS } = await import('./relayCrypto');
    const huge = 'A'.repeat(MAX_RELAY_BLOB_CHARS + 1);
    expect(await decryptRelayEnvelope(key, huge)).toBeNull();
  });

  it('is non-deterministic (fresh random IV each call) — same plaintext, different blobs', async () => {
    const key = await importRelayKey(freshKeyB64());
    const blob1 = await encryptRelayEnvelope(key, { hello: 'world' });
    const blob2 = await encryptRelayEnvelope(key, { hello: 'world' });
    expect(blob1).not.toBe(blob2);
  });
});
