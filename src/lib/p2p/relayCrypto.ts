/**
 * Client-side payload encryption for the boring room relay (`relayTransport.ts`
 * — the Excalidraw model, `relays/room-relay/`). Every value handed to the
 * relay is opaque ciphertext; nothing in this module ever runs on the relay
 * side (see `relays/room-relay/server.mjs`, which only ever touches base64
 * strings it never decodes).
 *
 * The key is `RoomCredentials.relayKey` (`roomDerivation.ts`) — HKDF-derived
 * from the share-link key with an `info` label distinct from `roomId`'s and
 * `password`'s, so it is cryptographically independent of both. It never
 * leaves the browser: it is imported here, used for AES-256-GCM, and never
 * serialized anywhere the relay (or any other network hop) can observe.
 *
 * Wire shape (what `encryptRelayEnvelope` returns / `decryptRelayEnvelope`
 * expects): base64url(iv[12 bytes] || AES-256-GCM ciphertext+tag) — the exact
 * same IV-prefixed-blob convention `crypto.ts`'s `encryptScenario` already
 * uses, so this isn't a new crypto pattern, just the same one applied to an
 * arbitrary JSON-serializable envelope instead of a whole Scenario.
 */

import { arrayBufferToBase64, base64ToArrayBuffer } from '@/lib/crypto';

/** Import raw HKDF-derived key material as a non-extractable AES-256-GCM
 * CryptoKey. Callers do this ONCE per session and reuse the key. */
export async function importRelayKey(rawKeyB64: string): Promise<CryptoKey> {
  const raw = base64ToArrayBuffer(rawKeyB64);
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/**
 * Pre-decrypt cap on an inbound relay blob (base64 chars), enforced BEFORE any
 * base64 decode / AES-GCM decrypt attempt — mirrors `shareLink.ts`'s
 * `MAX_FRAGMENT_LENGTH` rationale: a hostile or buggy peer could otherwise
 * make us pay for decoding+decrypting an oversized buffer before the AES-GCM
 * auth tag ever gets checked. Generous enough for the largest legitimate
 * payload (a snapshot message, capped at `MAX_SNAPSHOT_MESSAGE_CHARS` in
 * `protocol.ts`) plus AES-GCM/base64 overhead.
 */
export const MAX_RELAY_BLOB_CHARS = Math.ceil(((12 * 1024 * 1024 + 12 + 16) * 4) / 3) + 1024;

/** Encrypt any JSON-serializable value into an opaque base64url blob. */
export async function encryptRelayEnvelope(key: CryptoKey, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(value));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
  const blob = new Uint8Array(iv.length + ciphertext.byteLength);
  blob.set(iv, 0);
  blob.set(new Uint8Array(ciphertext), iv.length);
  return arrayBufferToBase64(blob.buffer);
}

/**
 * Decrypt a blob produced by `encryptRelayEnvelope`. NEVER throws — returns
 * `null` on ANY problem (oversized, malformed base64, truncated, wrong key,
 * tampered ciphertext) so every caller fails closed exactly like
 * `shareLink.ts`'s `parseShareLink`. The decrypted value is still UNTRUSTED
 * beyond "it round-tripped through our own AES-GCM key" — callers must still
 * run it through the existing wire-protocol validators (`validators.ts`)
 * before touching any store, same as every other inbound message.
 */
export async function decryptRelayEnvelope(
  key: CryptoKey,
  blobB64: string
): Promise<unknown | null> {
  if (typeof blobB64 !== 'string' || !blobB64 || blobB64.length > MAX_RELAY_BLOB_CHARS) return null;
  try {
    const blob = new Uint8Array(base64ToArrayBuffer(blobB64));
    if (blob.length < 13) return null; // shorter than iv(12) + at least 1 byte of tag/ciphertext
    const iv = blob.slice(0, 12);
    const ciphertext = blob.slice(12);
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    return JSON.parse(new TextDecoder().decode(plaintext));
  } catch {
    return null;
  }
}
