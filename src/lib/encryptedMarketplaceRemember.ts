import {
  AES_GCM_NONCE_BYTES,
  ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES,
  importMarketplaceRootKeyCapability,
} from './encryptedMarketplace';

const DB_NAME = 'cynario-campaign-unlocks';
const DB_VERSION = 1;
const DEVICE_STORE = 'device-keys';
const UNLOCK_STORE = 'unlocks';
const DEVICE_KEY_ID = 'origin-aes-gcm-v1';
const RECORD_FORMAT = 'cynario-campaign-unlock/1';

interface DeviceKeyRecord {
  id: typeof DEVICE_KEY_ID;
  key: CryptoKey;
}

interface RememberedUnlockRecord {
  sourceUrl: string;
  format: typeof RECORD_FORMAT;
  sourceId: string;
  revision: string;
  nonce: ArrayBuffer;
  ciphertext: ArrayBuffer;
  createdAt: string;
}

export interface RememberCampaignUnlockInput {
  sourceUrl: string;
  sourceId: string;
  revision: string;
  rootKey: Uint8Array;
}

export interface RestoreCampaignUnlockInput {
  sourceUrl: string;
  sourceId: string;
  revision: string;
}

export type CampaignUnlockGenerationToken = ArrayBuffer;

export interface RestoredCampaignUnlock {
  /** Non-extractable HKDF root capability. */
  rootKey: CryptoKey;
  /** Opaque generation token derived from the stored wrapping nonce. */
  token: CampaignUnlockGenerationToken;
}

function idbAvailable(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!idbAvailable()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DEVICE_STORE)) {
        db.createObjectStore(DEVICE_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(UNLOCK_STORE)) {
        db.createObjectStore(UNLOCK_STORE, { keyPath: 'sourceUrl' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
    request.onblocked = () => reject(new Error('IndexedDB open blocked'));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

async function withDb<T>(operation: (db: IDBDatabase) => Promise<T>, fallback: T): Promise<T> {
  if (!idbAvailable()) return fallback;
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    return await operation(db);
  } catch {
    return fallback;
  } finally {
    db?.close();
  }
}

async function readDeviceKey(db: IDBDatabase): Promise<CryptoKey | null> {
  const transaction = db.transaction(DEVICE_STORE, 'readonly');
  const record = await requestResult<DeviceKeyRecord | undefined>(
    transaction.objectStore(DEVICE_STORE).get(DEVICE_KEY_ID)
  );
  return isDeviceKey(record?.key) ? record.key : null;
}

async function getOrCreateDeviceKey(db: IDBDatabase): Promise<CryptoKey> {
  const candidate = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  if (!isDeviceKey(candidate)) throw new Error('Device key generation failed');

  const transaction = db.transaction(DEVICE_STORE, 'readwrite');
  const done = transactionDone(transaction);
  try {
    const store = transaction.objectStore(DEVICE_STORE);
    const current = await requestResult<DeviceKeyRecord | undefined>(store.get(DEVICE_KEY_ID));
    if (current !== undefined) {
      if (!isDeviceKey(current.key)) throw new Error('Stored device key is invalid');
      await done;
      return current.key;
    }

    await requestResult(store.put({ id: DEVICE_KEY_ID, key: candidate }));
    await done;
    return candidate;
  } catch (error) {
    try {
      transaction.abort();
    } catch {
      // The transaction already completed or aborted.
    }
    await done.catch(() => undefined);
    throw error;
  }
}

/** Persist only a device-key-wrapped root capability. The password is never accepted here. */
export async function rememberCampaignUnlock(input: RememberCampaignUnlockInput): Promise<boolean> {
  if (!validBinding(input.sourceUrl, input.sourceId, input.revision)) return false;
  if (
    !(input.rootKey instanceof Uint8Array) ||
    input.rootKey.byteLength !== ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES
  ) {
    return false;
  }

  return withDb<boolean>(async (db) => {
    const deviceKey = await getOrCreateDeviceKey(db);
    const nonce = crypto.getRandomValues(new Uint8Array(AES_GCM_NONCE_BYTES));
    const ciphertext = await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: copyBuffer(nonce),
        additionalData: copyBuffer(bindingAad(input)),
        tagLength: 128,
      },
      deviceKey,
      copyBuffer(input.rootKey)
    );
    const record: RememberedUnlockRecord = {
      sourceUrl: input.sourceUrl,
      format: RECORD_FORMAT,
      sourceId: input.sourceId,
      revision: input.revision,
      nonce: copyBuffer(nonce),
      ciphertext,
      createdAt: new Date().toISOString(),
    };
    const transaction = db.transaction(UNLOCK_STORE, 'readwrite');
    const done = transactionDone(transaction);
    transaction.objectStore(UNLOCK_STORE).put(record);
    await done;
    return true;
  }, false);
}

/** Restore a non-extractable HKDF root capability only for the exact source revision. */
export async function restoreRememberedCampaignUnlock(
  input: RestoreCampaignUnlockInput
): Promise<RestoredCampaignUnlock | null> {
  if (!validBinding(input.sourceUrl, input.sourceId, input.revision)) return null;

  return withDb<RestoredCampaignUnlock | null>(async (db) => {
    const deviceKey = await readDeviceKey(db);
    if (!deviceKey) return null;
    const transaction = db.transaction(UNLOCK_STORE, 'readonly');
    const record = await requestResult<RememberedUnlockRecord | undefined>(
      transaction.objectStore(UNLOCK_STORE).get(input.sourceUrl)
    );
    if (!isRememberedRecord(record)) return null;
    const token = copyArrayBuffer(record.nonce);
    if (record.sourceId !== input.sourceId || record.revision !== input.revision) {
      await deleteUnlockRecordIfTokenMatches(db, input.sourceUrl, token);
      return null;
    }

    let rawRootKey: Uint8Array | null = null;
    try {
      rawRootKey = new Uint8Array(
        await crypto.subtle.decrypt(
          {
            name: 'AES-GCM',
            iv: record.nonce,
            additionalData: copyBuffer(bindingAad(input)),
            tagLength: 128,
          },
          deviceKey,
          record.ciphertext
        )
      );
      if (rawRootKey.byteLength !== ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES) {
        throw new Error('Remembered root key has the wrong size');
      }
      return {
        rootKey: await importMarketplaceRootKeyCapability(rawRootKey),
        token,
      };
    } catch {
      await deleteUnlockRecordIfTokenMatches(db, input.sourceUrl, token);
      return null;
    } finally {
      rawRootKey?.fill(0);
    }
  }, null);
}

/** Delete a stale wrapped root only if it is still the exact restored generation. */
export async function deleteRememberedCampaignUnlockIfTokenMatches(
  sourceUrl: string,
  token: CampaignUnlockGenerationToken
): Promise<boolean> {
  if (typeof sourceUrl !== 'string' || !sourceUrl || !isGenerationToken(token)) return false;
  return withDb<boolean>(
    (db) => deleteUnlockRecordIfTokenMatches(db, sourceUrl, copyArrayBuffer(token)),
    false
  );
}

/** Delete only this source's wrapped root capability; the origin device key remains reusable. */
export async function forgetCampaignUnlock(sourceUrl: string): Promise<boolean> {
  if (typeof sourceUrl !== 'string' || !sourceUrl) return false;
  return withDb<boolean>(async (db) => {
    await deleteUnlockRecord(db, sourceUrl);
    return true;
  }, false);
}

async function deleteUnlockRecordIfTokenMatches(
  db: IDBDatabase,
  sourceUrl: string,
  token: CampaignUnlockGenerationToken
): Promise<boolean> {
  const transaction = db.transaction(UNLOCK_STORE, 'readwrite');
  const done = transactionDone(transaction);
  const store = transaction.objectStore(UNLOCK_STORE);
  const current = await requestResult<unknown>(store.get(sourceUrl));
  const currentToken = rememberedRecordToken(current);
  if (!currentToken || !buffersEqual(currentToken, token)) {
    await done;
    return false;
  }
  await requestResult(store.delete(sourceUrl));
  await done;
  return true;
}

async function deleteUnlockRecord(db: IDBDatabase, sourceUrl: string): Promise<void> {
  const transaction = db.transaction(UNLOCK_STORE, 'readwrite');
  const done = transactionDone(transaction);
  await requestResult(transaction.objectStore(UNLOCK_STORE).delete(sourceUrl));
  await done;
}

function bindingAad(input: RestoreCampaignUnlockInput): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      format: RECORD_FORMAT,
      sourceUrl: input.sourceUrl,
      sourceId: input.sourceId,
      revision: input.revision,
    })
  );
}

function validBinding(sourceUrl: string, sourceId: string, revision: string): boolean {
  return (
    typeof sourceUrl === 'string' &&
    sourceUrl.length > 0 &&
    sourceUrl.length <= 2_048 &&
    typeof sourceId === 'string' &&
    sourceId.length > 0 &&
    sourceId.length <= 256 &&
    typeof revision === 'string' &&
    revision.length > 0 &&
    revision.length <= 256
  );
}

function isDeviceKey(value: unknown): value is CryptoKey {
  if (Object.prototype.toString.call(value) !== '[object CryptoKey]') return false;
  const key = value as CryptoKey;
  return (
    key.type === 'secret' &&
    !key.extractable &&
    key.algorithm.name === 'AES-GCM' &&
    key.usages.includes('encrypt') &&
    key.usages.includes('decrypt')
  );
}

function isRememberedRecord(value: unknown): value is RememberedUnlockRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<RememberedUnlockRecord>;
  return (
    record.format === RECORD_FORMAT &&
    typeof record.sourceUrl === 'string' &&
    typeof record.sourceId === 'string' &&
    typeof record.revision === 'string' &&
    isGenerationToken(record.nonce) &&
    Object.prototype.toString.call(record.ciphertext) === '[object ArrayBuffer]' &&
    record.ciphertext?.byteLength === ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES + 16
  );
}

function rememberedRecordToken(value: unknown): ArrayBuffer | null {
  if (!value || typeof value !== 'object') return null;
  const nonce = (value as { nonce?: unknown }).nonce;
  return isGenerationToken(nonce) ? nonce : null;
}

function isGenerationToken(value: unknown): value is CampaignUnlockGenerationToken {
  return (
    Object.prototype.toString.call(value) === '[object ArrayBuffer]' &&
    (value as ArrayBuffer).byteLength === AES_GCM_NONCE_BYTES
  );
}

function buffersEqual(left: ArrayBuffer, right: ArrayBuffer): boolean {
  if (left.byteLength !== right.byteLength) return false;
  const leftBytes = new Uint8Array(left);
  const rightBytes = new Uint8Array(right);
  let difference = 0;
  for (let index = 0; index < leftBytes.byteLength; index += 1) {
    difference |= leftBytes[index] ^ rightBytes[index];
  }
  return difference === 0;
}

function copyArrayBuffer(buffer: ArrayBuffer): ArrayBuffer {
  return buffer.slice(0);
}

function copyBuffer(bytes: Uint8Array): ArrayBuffer {
  return new Uint8Array(bytes).buffer;
}

/** TEST-ONLY: remove the campaign unlock database between isolated cases. */
export function __deleteCampaignUnlockDatabaseForTest(): Promise<void> {
  return new Promise((resolve) => {
    if (!idbAvailable()) {
      resolve();
      return;
    }
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}
