/**
 * Live-session room credentials — derived from the compact room capability,
 * never transmitted anywhere themselves.
 *
 * WHY HKDF, AND WHAT IT BUYS US (read this before touching this file):
 *
 * A compact `/live` invitation carries an independent random 256-bit bearer
 * capability, not Scenario ciphertext or the snapshot decryption key. Giving
 * that capability directly to Trystero as the room id would expose the room
 * secret to signaling infrastructure. That must never happen.
 *
 * Instead we run the capability through HKDF-SHA256 (a one-way key-derivation
 * function, RFC 5869 — native in Web Crypto) with different `info` labels
 * per output, to get values that are cryptographically independent of each
 * other and of the original key:
 *
 *   roomId   = HKDF(ikm = shareKey, salt = SALT, info = "room-id")    → given to Trystero/the tracker
 *   password = HKDF(ikm = shareKey, salt = SALT, info = "room-pw")    → given to Trystero for its own
 *                                                                        session-description encryption
 *   relayKey = HKDF(ikm = shareKey, salt = SALT, info = "relay-key")  → given to NOTHING — used
 *                                                                        LOCALLY (both peers derive it
 *                                                                        independently) to AES-256-GCM
 *                                                                        encrypt every payload before
 *                                                                        the boring room relay
 *                                                                        (`relayTransport.ts`) ever sees
 *                                                                        it. See that module's header.
 *
 * Properties this gives us, matching the threat-model's build gate
 * (docs/zero-knowledge-sharing.md "Signaling trust is a metadata concern"):
 *   - The tracker only ever learns `roomId` — a 128-bit value indistinguishable
 *     from random. HKDF's one-wayness means the tracker CANNOT recover the
 *     original live-room capability from it.
 *   - `roomId`, `password`, and `relayKey` are independent outputs of the same
 *     KDF (via distinct `info` labels) — compromising one signaling/relay
 *     channel doesn't hand an attacker either of the other two secrets "for
 *     free." In particular, the room-relay operator sees `roomId` (as the
 *     room to broadcast within) but NEVER `relayKey` — that value never
 *     leaves either peer's browser.
 *   - `roomId` is derived, not chosen, so it's automatically high-entropy and
 *     unguessable (the threat model's "room ids must never be a human-
 *     readable/guessable string" requirement) — no separate randomness
 *     bookkeeping needed.
 *   - Because both peers hold the identical live capability, both derive the
 *     identical (roomId, password, relayKey) triple locally — no extra
 *     handshake or secret exchange is required.
 *
 * The salt is a fixed, PUBLIC, app-specific string (HKDF salts are not
 * required to be secret — the security lives entirely in `ikm`, the actual
 * capability). It exists only to domain-separate this derivation from any
 * other HKDF use Cynario might add later.
 */

import { base64ToArrayBuffer, arrayBufferToBase64 } from '@/lib/crypto';
import { parseLiveCapability } from '@/lib/liveInvite';

const ROOM_SALTS = {
  live: 'cynario-live-session-hkdf-v1',
  handoff: 'cynario-handoff-hkdf-v1',
} as const;
const ROOM_ID_INFO = 'cynario-live-room-id-v1';
const ROOM_PASSWORD_INFO = 'cynario-live-room-password-v1';
const RELAY_KEY_INFO = 'cynario-live-relay-key-v1';

function textToBuffer(s: string): ArrayBuffer {
  return new TextEncoder().encode(s).buffer as ArrayBuffer;
}

function bufferToHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface RoomCredentials {
  /** Given to Trystero's `joinRoom(config, roomId)` — the only thing a
   * signaling tracker ever sees. 128 bits of entropy, hex-encoded. */
  roomId: string;
  /** Given to Trystero's `joinRoom({ password, ... })` — encrypts session
   * descriptions in transit over the signaling channel. */
  password: string;
  /**
   * Raw AES-256-GCM key material (base64url, 256 bits), NEVER given to any
   * server/relay — imported locally via `relayCrypto.ts`'s `importRelayKey`
   * and used to encrypt/decrypt every payload sent over the boring room
   * relay (`relayTransport.ts`). Independent of `roomId`/`password` by
   * construction (distinct HKDF `info` label) — a relay operator who somehow
   * learned `roomId` still cannot derive this.
   */
  relayKey: string;
}

/**
 * Derive room credentials from a canonical 32-byte live capability. Pure and
 * deterministic: every peer holding the same capability derives the same room
 * without an additional exchange. Legacy `.live` snapshot keys have the same
 * canonical byte shape and therefore remain compatible.
 */
export async function deriveRoomCredentials(
  capability: string,
  scope: keyof typeof ROOM_SALTS = 'live'
): Promise<RoomCredentials> {
  const parsed = parseLiveCapability(capability);
  if (!parsed.ok) throw new Error('Invalid live-session capability.');
  const ikm = base64ToArrayBuffer(parsed.capability);
  const salt = textToBuffer(ROOM_SALTS[scope]);

  const hkdfKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);

  const roomIdBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info: textToBuffer(ROOM_ID_INFO) },
    hkdfKey,
    128
  );
  const passwordBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info: textToBuffer(ROOM_PASSWORD_INFO) },
    hkdfKey,
    256
  );
  const relayKeyBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info: textToBuffer(RELAY_KEY_INFO) },
    hkdfKey,
    256
  );

  return {
    roomId: bufferToHex(roomIdBits),
    password: arrayBufferToBase64(passwordBits),
    relayKey: arrayBufferToBase64(relayKeyBits),
  };
}
