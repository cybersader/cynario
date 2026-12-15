/**
 * Content-addressed asset references — the PURE layer (no IndexedDB, no DOM).
 *
 * A Cynario media asset is addressed by the lowercase-hex SHA-256 of its bytes
 * and referenced from scenario JSON as the opaque string
 * `asset:sha256-<64 hex chars>`. Content addressing buys three things for free:
 *   - dedup: identical bytes → identical key → stored once;
 *   - integrity: the ref *is* the checksum, so a tampered/corrupted blob can be
 *     detected on read by re-hashing (see assetStore.getAsset);
 *   - portability: the ref survives export/import and P2P transfer unchanged.
 *
 * TRUST BOUNDARY: `parseAssetRef` runs on strings that arrive from UNTRUSTED
 * imported scenarios (opened file / pasted JSON / P2P peer). It is deliberately
 * strict and fail-closed — the regex anchors the whole string, demands exactly
 * 64 lowercase hex chars, and returns `null` for anything else (uppercase hex,
 * short/long hex, `javascript:`, `data:`, plain URLs, extra whitespace). Callers
 * MUST treat `null` as "not an asset ref" and never fall through to loading the
 * raw string as a URL.
 *
 * These functions are pure + deterministic and MUST stay free of IndexedDB/DOM
 * so they can be unit-tested and reused anywhere (validator, exporter, player).
 */

import { sha256BlobHex } from '../crypto/incrementalSha256';

/**
 * Canonical content-addressed reference stored in scenario JSON.
 * @pattern ^asset:sha256-[0-9a-f]{64}$
 */
export type AssetRef = `asset:sha256-${string}`;

/** Strict, whole-string match: `asset:sha256-` + exactly 64 lowercase hex. */
const ASSET_REF_RE = /^asset:sha256-([0-9a-f]{64})$/;

/** A bare 64-char lowercase-hex SHA-256 digest. */
const HASH_RE = /^[0-9a-f]{64}$/;

/**
 * MIME allowlist for what the store will ACCEPT on write (v1). The asset store
 * is a trust boundary: a `.cynario.zip` bundle import will write through the
 * same `putAsset` API later, so the media-type gate must live in the store, not
 * in the upload UI. v1 permits image + video families only; the allowlist is a
 * parameter (`putAsset(..., { allow })`) so a later slice can widen it (audio,
 * captions) without loosening the default.
 */
export const DEFAULT_MIME_PREFIXES: readonly string[] = ['image/', 'video/'];

/** Default hard cap for a single asset's byte size (200 MB). */
export const DEFAULT_MAX_BYTES = 200 * 1024 * 1024;

/** Ordinary video upload/import cap; other media retain their own limits. */
export const DEFAULT_VIDEO_MAX_BYTES = 320 * 1024 * 1024;

/** SHA-256 a Blob incrementally without collecting the whole value in memory. */
export async function hashBlob(blob: Blob, signal?: AbortSignal): Promise<string> {
  return sha256BlobHex(blob, signal);
}

/** True iff `hash` is a well-formed bare SHA-256 hex digest. */
export function isValidHash(hash: unknown): hash is string {
  return typeof hash === 'string' && HASH_RE.test(hash);
}

/**
 * Build the canonical reference string for a hash. Throws on a malformed hash
 * (a programming error — callers pass hashes produced by `hashBlob`), keeping
 * the ref format impossible to construct from junk.
 */
export function assetRef(hash: string): AssetRef {
  if (!isValidHash(hash)) {
    throw new Error('assetRef: expected a 64-char lowercase hex SHA-256 hash');
  }
  return `asset:sha256-${hash}`;
}

/**
 * Parse an UNTRUSTED string into `{ hash }`, or `null` if it is not a
 * well-formed asset ref. Fail-closed: no normalization, no lowercasing, no
 * trimming — the caller's stored ref must already be canonical.
 */
export function parseAssetRef(raw: unknown): { hash: string } | null {
  if (typeof raw !== 'string') return null;
  const m = ASSET_REF_RE.exec(raw);
  return m ? { hash: m[1] } : null;
}

/** True iff `raw` is a canonical asset ref (thin boolean over parseAssetRef). */
export function isAssetRef(raw: unknown): boolean {
  return parseAssetRef(raw) !== null;
}

/**
 * Validate a blob's media type against an allowlist of prefixes. Empty/missing
 * type fails closed (an untrusted bundle could omit it). Returns `null` when
 * acceptable, or an error string suitable for surfacing to the upload UI.
 */
export function checkMimeAllowed(
  type: string | undefined,
  allow: readonly string[] = DEFAULT_MIME_PREFIXES
): string | null {
  const t = (type ?? '').toLowerCase();
  if (t === '') return 'File has no media type; refusing to store.';
  if (allow.some((p) => t.startsWith(p))) return null;
  return `Unsupported media type "${t}". Allowed: ${allow.join(', ')}`;
}

/**
 * Validate a byte size against a cap. Returns `null` when acceptable, or an
 * error string. Zero-length is rejected (an empty asset is never intended).
 */
export function checkSizeAllowed(
  size: number,
  maxBytes: number = DEFAULT_MAX_BYTES
): string | null {
  if (!Number.isFinite(size) || size <= 0) return 'File is empty.';
  if (size > maxBytes) {
    const mb = (maxBytes / (1024 * 1024)).toFixed(0);
    return `File is too large (max ${mb} MB).`;
  }
  return null;
}
