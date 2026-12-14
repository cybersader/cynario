/**
 * Binary ⇄ base64 helpers for wire messages that carry raw bytes (Yjs CRDT
 * updates) inside an otherwise-JSON envelope — see `textCrdt.ts` (encode side)
 * and `validators.ts` (decode side, untrusted input).
 *
 * Deliberately NOT sent as a raw `ArrayBufferView` over Trystero even though
 * `DataPayload` supports that natively (`Blob | ArrayBuffer | ArrayBufferView`
 * per `@trystero-p2p/core`'s types) — base64-in-JSON keeps this message kind
 * consistent with the other three (op/snapshot/presence are all plain JSON)
 * and lets it reuse the SAME `exceedsCharBudget` size-cap helper the rest of
 * `validators.ts` already uses, instead of a second, binary-shaped validation
 * path. The ~33% size overhead is the accepted cost of that consistency for
 * this spike; raw-binary transport is a documented follow-up in
 * `dd-2026-07-13-concurrent-editing.md` before this leaves flagged-spike
 * status.
 */

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/** Throws on invalid base64 — callers (validators.ts) must catch. */
export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
