/**
 * Content-addressed media asset store — IndexedDB metadata plus OPFS bytes
 * where available (video-upload v2).
 *
 * WHY: scenarios reference media by content hash (`asset:sha256-…`, see
 * ./assetRef). localStorage can't hold video (5–10 MB, base64 inflation).
 * OPFS keeps large bytes disk-backed where available; IndexedDB remains the
 * metadata/index and backwards-compatible Blob fallback. This module is the single
 * place media bytes are written, read, and integrity-checked. Playback is via
 * `URL.createObjectURL` (see assetObjectUrl) — zero server, bytes never leave
 * the device unless the author exports/shares.
 *
 * DESIGN:
 *   - Content-addressed: the SHA-256 of the bytes is the primary key, so
 *     identical uploads DEDUP to one record and refs are stable across
 *     export/import/P2P.
 *   - Integrity-on-read: getAsset re-hashes the stored blob and, on mismatch,
 *     DELETES the record and returns null (tamper / disk corruption → the
 *     player degrades to poster + button, never plays unverified bytes).
 *   - Quota guardrails: storageEstimate() surfaces usage/quota so the upload UI
 *     can warn before the browser hard-fails a write.
 *
 * TRUST BOUNDARY: every write goes through putAsset, which enforces the MIME
 * allowlist + configured size policy HERE, not in the UI. Ordinary uploads and
 * hostile ZIP imports keep the 200 MiB default; authenticated protected-media
 * transfers may explicitly remove that product cap only while pinning the final
 * content hash and performing quota-aware staging. A `.cynario.zip` bundle import
 * (v3) will write imported bytes through this same API, so the validation must
 * live at this sink. Reads are fail-closed (verify-then-serve).
 *
 * GRACEFUL DEGRADATION: when `indexedDB` is undefined (SSR, a locked-down
 * browser, a non-DOM context) every method resolves to a null/false/`{error}`
 * result and NEVER throws to the caller — the feature simply reports itself
 * unavailable.
 *
 * REVOKE CONTRACT: assetObjectUrl returns a fresh object URL that pins the blob
 * in memory until revoked. The CALLER owns it and MUST call
 * `URL.revokeObjectURL(url)` when the media element is torn down (e.g. on
 * scene change / component unmount). Failing to revoke leaks memory for the
 * page's lifetime. This module never revokes on the caller's behalf.
 *
 * FUTURE CONSUMERS (design the API so these slot in without rework):
 *   - `asset:` src resolution: coerceVideoSrc (src/lib/video/videoScene.ts) will
 *     accept an asset ref and resolve it through getAsset/assetObjectUrl.
 *   - zip bundle export/import (v3): listAssets + getAsset to pack; putAsset to
 *     unpack (same validation sink).
 *   - P2P chunk transfer (later): hash-addressed records map cleanly to
 *     content-addressed chunk exchange.
 */

import {
  hashBlob,
  assetRef,
  isValidHash,
  checkMimeAllowed,
  checkSizeAllowed,
  DEFAULT_MAX_BYTES,
  DEFAULT_MIME_PREFIXES,
} from './assetRef';
import type { AssetRef } from './assetRef';

export type { AssetRef } from './assetRef';
export {
  hashBlob,
  assetRef,
  parseAssetRef,
  isAssetRef,
  isValidHash,
  checkMimeAllowed,
  checkSizeAllowed,
  DEFAULT_MAX_BYTES,
  DEFAULT_MIME_PREFIXES,
} from './assetRef';

const DB_NAME = 'cynario-assets';
const DB_VERSION = 1;
const STORE = 'assets';
const OPFS_ASSET_DIRECTORY = 'cynario-assets';

/**
 * Asset metadata. Existing records keep their IndexedDB Blob; OPFS-capable
 * browsers store new bytes in a durable content-addressed file so a large
 * protected transfer is never copied through one whole JavaScript buffer.
 */
export interface AssetRecord {
  /** Primary key: lowercase-hex SHA-256 of the blob bytes. */
  hash: string;
  blob?: Blob;
  opfsName?: string;
  /** MIME type captured at write time (validated against the allowlist). */
  type: string;
  size: number;
  /** ISO 8601 timestamp of first write (idempotent re-puts do not update it). */
  createdAt: string;
}

/** Lightweight listing row (no blob — cheap to enumerate for a manager UI). */
export interface AssetSummary {
  hash: string;
  size: number;
  type: string;
}

/** Success shape from putAsset. */
export interface PutOk {
  ref: AssetRef;
  hash: string;
  size: number;
  /** Whether this call created the record or reused an existing content address. */
  stored: 'created' | 'existing';
}
/** Failure shape from putAsset (surfaced to the upload UI). */
export interface PutErr {
  error: string;
  code?: 'unavailable' | 'invalid' | 'integrity-mismatch' | 'quota-exceeded' | 'write-failed';
}

export interface PutOptions {
  /** Byte cap for this write (default 200 MB); null is an explicit streamed-media escape hatch. */
  maxBytes?: number | null;
  /** MIME prefix allowlist (default image/ + video/). */
  allow?: readonly string[];
  /** Require the final content hash to match a protected asset reference. */
  expectedHash?: string;
}

/** True iff a usable IndexedDB is present in this environment. */
function idbAvailable(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

/**
 * Open (and, on first use, create) the asset DB. Rejects if IndexedDB is
 * unavailable or the open fails — every public method wraps this in a
 * try/catch so the rejection becomes a null/false/error result, never a throw.
 */
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!idbAvailable()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (e) {
      reject(e);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'hash' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB open blocked'));
  });
}

/** Promise-wrap a single request and wait for its transaction to commit. */
function runRequest<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return new Promise((resolve, reject) => {
    let tx: IDBTransaction;
    let req: IDBRequest<T>;
    let result: T;
    let requestSucceeded = false;
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    try {
      tx = db.transaction(STORE, mode);
      req = fn(tx.objectStore(STORE));
    } catch (e) {
      fail(e);
      return;
    }
    req.onsuccess = () => {
      result = req.result;
      requestSucceeded = true;
    };
    req.onerror = () => fail(req.error ?? new Error('IndexedDB request failed'));
    tx.oncomplete = () => {
      if (settled) return;
      if (!requestSucceeded) {
        fail(new Error('IndexedDB transaction completed without a request result'));
        return;
      }
      settled = true;
      resolve(result);
    };
    tx.onerror = () => fail(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => fail(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

async function withDb<T>(fn: (db: IDBDatabase) => Promise<T>, fallback: T): Promise<T> {
  if (!idbAvailable()) return fallback;
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    return await fn(db);
  } catch {
    return fallback;
  } finally {
    db?.close();
  }
}

async function opfsAssetDirectory(create: boolean): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (typeof navigator === 'undefined') return null;
    const storage = navigator.storage as StorageManager & {
      getDirectory?: () => Promise<FileSystemDirectoryHandle>;
    };
    if (typeof storage?.getDirectory !== 'function') return null;
    const root = await storage.getDirectory();
    return await root.getDirectoryHandle(OPFS_ASSET_DIRECTORY, { create });
  } catch {
    return null;
  }
}

async function persistAssetInOpfs(blob: Blob, hash: string): Promise<string | null> {
  const directory = await opfsAssetDirectory(true);
  if (!directory) return null;
  const name = `${hash}.bin`;
  const handle = await directory.getFileHandle(name, { create: true });
  const writable = await handle.createWritable({ keepExistingData: false });
  const reader = blob.stream().getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      await writable.write(value);
    }
    await writable.close();
    return name;
  } catch (error) {
    try {
      await writable.abort(error);
    } catch {
      // The content-addressed file is removed below.
    }
    try {
      await directory.removeEntry(name);
    } catch {
      // Missing partial output is already clean.
    }
    throw error;
  } finally {
    reader.releaseLock();
  }
}

async function blobForRecord(record: AssetRecord): Promise<Blob | null> {
  if (record.blob) return record.blob;
  if (!record.opfsName) return null;
  const directory = await opfsAssetDirectory(false);
  if (!directory) return null;
  try {
    const handle = await directory.getFileHandle(record.opfsName);
    const file = await handle.getFile();
    if (file.size !== record.size) return null;
    return file.slice(0, file.size, record.type);
  } catch {
    return null;
  }
}

async function removeOpfsAsset(record: AssetRecord | undefined): Promise<void> {
  if (!record?.opfsName) return;
  const directory = await opfsAssetDirectory(false);
  if (!directory) return;
  try {
    await directory.removeEntry(record.opfsName);
  } catch {
    // Missing content-addressed bytes are already clean.
  }
}

/**
 * Hash → configured size policy → MIME-check → optional expected-hash pin → store.
 * Idempotent: an already-present hash is
 * a SUCCESS without rewriting the blob (content addressing guarantees the bytes
 * are identical). Returns `{ error }` (never throws) on any rejection so the
 * upload UI can show a clear message and fail closed.
 */
export async function putAsset(blob: Blob, opts: PutOptions = {}): Promise<PutOk | PutErr> {
  if (!blob || typeof blob.size !== 'number' || typeof blob.slice !== 'function') {
    return { error: 'No file to store.', code: 'invalid' };
  }
  const size = blob.size;
  const sizeErr =
    opts.maxBytes === null
      ? !Number.isSafeInteger(size) || size <= 0
        ? 'File is empty or has an invalid size.'
        : null
      : checkSizeAllowed(size, opts.maxBytes ?? DEFAULT_MAX_BYTES);
  if (sizeErr) return { error: sizeErr, code: 'invalid' };

  const type = blob.type ?? '';
  const mimeErr = checkMimeAllowed(type, opts.allow ?? DEFAULT_MIME_PREFIXES);
  if (mimeErr) return { error: mimeErr, code: 'invalid' };
  if (opts.expectedHash !== undefined && !isValidHash(opts.expectedHash)) {
    return { error: 'Expected asset hash is invalid.', code: 'invalid' };
  }

  if (!idbAvailable()) {
    return { error: 'Local storage for media is unavailable here.', code: 'unavailable' };
  }

  let hash: string;
  try {
    hash = await hashBlob(blob);
  } catch {
    return { error: 'Could not hash the file.', code: 'invalid' };
  }
  if (opts.expectedHash !== undefined && hash !== opts.expectedHash) {
    return { error: 'Asset content does not match its expected hash.', code: 'integrity-mismatch' };
  }

  let db: IDBDatabase | null = null;
  let opfsName: string | null = null;
  try {
    db = await openDb();
    // Idempotent when the indexed record still has readable backing bytes. A
    // stale OPFS record is removed so a later protected import can repair it.
    let existing = await runRequest<AssetRecord | undefined>(db, 'readonly', (s) => s.get(hash));
    if (existing && !(await blobForRecord(existing))) {
      await runRequest(db, 'readwrite', (s) => s.delete(hash));
      await removeOpfsAsset(existing);
      existing = undefined;
    }
    if (!existing) {
      opfsName = await persistAssetInOpfs(blob, hash);
      const record: AssetRecord = {
        hash,
        ...(opfsName ? { opfsName } : { blob }),
        type,
        size,
        createdAt: new Date().toISOString(),
      };
      await runRequest(db, 'readwrite', (s) => s.put(record));
    }
    return {
      ref: assetRef(hash),
      hash,
      size,
      stored: existing ? 'existing' : 'created',
    };
  } catch (error) {
    if (opfsName) {
      await removeOpfsAsset({
        hash,
        opfsName,
        type,
        size,
        createdAt: '',
      });
    }
    if (isQuotaExceededError(error)) {
      return {
        error: 'The browser does not have enough storage for this media.',
        code: 'quota-exceeded',
      };
    }
    return { error: 'Could not store the file.', code: 'write-failed' };
  } finally {
    db?.close();
  }
}

/**
 * Read a blob by hash, VERIFYING integrity: the stored bytes are re-hashed and,
 * on any mismatch, the record is deleted and `null` is returned (fail-closed —
 * never serve tampered/corrupted bytes). Returns `null` for a missing record,
 * an invalid hash, or an unavailable store.
 */
export async function getAsset(hash: string): Promise<Blob | null> {
  if (!isValidHash(hash)) return null;
  return withDb<Blob | null>(async (db) => {
    const rec = await runRequest<AssetRecord | undefined>(db, 'readonly', (s) => s.get(hash));
    if (!rec) return null;
    const blob = await blobForRecord(rec);
    let actual: string | null = null;
    if (blob) {
      try {
        actual = await hashBlob(blob);
      } catch {
        // Unreadable backing is treated as corruption below.
      }
    }
    if (!blob || actual !== hash) {
      // Missing, unreadable, or corrupt backing must not leave a poisoned record
      // that would make later idempotent imports skip the repair write.
      try {
        await runRequest(db, 'readwrite', (s) => s.delete(hash));
        await removeOpfsAsset(rec);
      } catch {
        /* best-effort cleanup */
      }
      return null;
    }
    return blob;
  }, null);
}

/** True iff a record exists for `hash`. Does NOT verify integrity (cheap probe). */
export async function hasAsset(hash: string): Promise<boolean> {
  if (!isValidHash(hash)) return false;
  return withDb<boolean>(async (db) => {
    const n = await runRequest<number>(db, 'readonly', (s) => s.count(hash));
    return n > 0;
  }, false);
}

/** Delete a record by hash. Resolves true if the store was reachable. */
export async function deleteAsset(hash: string): Promise<boolean> {
  if (!isValidHash(hash)) return false;
  return withDb<boolean>(async (db) => {
    const record = await runRequest<AssetRecord | undefined>(db, 'readonly', (s) => s.get(hash));
    await runRequest(db, 'readwrite', (s) => s.delete(hash));
    await removeOpfsAsset(record);
    return true;
  }, false);
}

/** Enumerate stored assets as lightweight summaries (no blobs loaded). */
export async function listAssets(): Promise<AssetSummary[]> {
  return withDb<AssetSummary[]>(async (db) => {
    const all = await runRequest<AssetRecord[]>(db, 'readonly', (s) => s.getAll());
    return (all ?? []).map((r) => ({ hash: r.hash, size: r.size, type: r.type }));
  }, []);
}

/**
 * Resolve a hash to a fresh object URL for playback, or `null` if the asset is
 * missing / fails integrity / the store is unavailable. REVOKE CONTRACT: the
 * caller owns the returned URL and MUST call `URL.revokeObjectURL(url)` when the
 * consuming media element is torn down. This function never revokes for you.
 */
export async function assetObjectUrl(hash: string): Promise<string | null> {
  const blob = await getAsset(hash);
  if (!blob) return null;
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  try {
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

/**
 * Storage guardrail surface for the upload UI: best-effort usage/quota via
 * `navigator.storage.estimate()`. Returns `null` when the API is unavailable.
 */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
    const est = await navigator.storage.estimate();
    return { usage: est.usage ?? 0, quota: est.quota ?? 0 };
  } catch {
    return null;
  }
}

export interface AssetStoragePreflight {
  status: 'available' | 'insufficient' | 'unknown';
  requiredBytes: number;
  usage?: number;
  quota?: number;
  availableBytes?: number;
  reserveBytes?: number;
}

const STORAGE_RESERVE_MIN_BYTES = 64 * 1024 * 1024;
const STORAGE_RESERVE_FRACTION = 0.05;

/** Best-effort quota preflight; the actual write remains authoritative. */
export async function preflightAssetStorage(requiredBytes: number): Promise<AssetStoragePreflight> {
  if (!Number.isSafeInteger(requiredBytes) || requiredBytes < 1) {
    throw new TypeError('Required asset storage bytes must be a positive safe integer.');
  }
  const estimate = await storageEstimate();
  if (!estimate || estimate.quota <= 0) return { status: 'unknown', requiredBytes };
  const usage = Math.max(0, estimate.usage);
  const quota = Math.max(0, estimate.quota);
  const availableBytes = Math.max(0, quota - usage);
  const reserveBytes = Math.max(
    STORAGE_RESERVE_MIN_BYTES,
    Math.floor(quota * STORAGE_RESERVE_FRACTION)
  );
  return {
    status: availableBytes - reserveBytes >= requiredBytes ? 'available' : 'insufficient',
    requiredBytes,
    usage,
    quota,
    availableBytes,
    reserveBytes,
  };
}

/** Request persistent browser storage only after an explicit user action. */
export async function requestPersistentAssetStorage(): Promise<boolean | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage) return null;
    if (typeof navigator.storage.persisted === 'function') {
      const alreadyPersistent = await navigator.storage.persisted();
      if (alreadyPersistent) return true;
    }
    if (typeof navigator.storage.persist !== 'function') return null;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

function isQuotaExceededError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'name' in error &&
    (error as { name?: unknown }).name === 'QuotaExceededError'
  );
}
