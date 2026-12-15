import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import {
  forgetCampaignUnlock,
  deleteRememberedCampaignUnlockIfTokenMatches,
  rememberCampaignUnlock,
  restoreRememberedCampaignUnlock,
} from './encryptedMarketplaceRemember';

const globals = globalThis as { indexedDB?: IDBFactory };
const originalIndexedDb = globals.indexedDB;
const SOURCE_URL = 'https://campaign.example/protected/index.json';
const SOURCE_ID = 'acme.security';
const REVISION = '2026-07-r1';

beforeEach(() => {
  globals.indexedDB = new IDBFactory();
});

afterAll(() => {
  globals.indexedDB = originalIndexedDb;
});

function rootKey(seed = 1): Uint8Array {
  return Uint8Array.from({ length: 32 }, (_, index) => (seed + index) & 0xff);
}

function binding(
  overrides: Partial<{ sourceUrl: string; sourceId: string; revision: string }> = {}
) {
  return {
    sourceUrl: overrides.sourceUrl ?? SOURCE_URL,
    sourceId: overrides.sourceId ?? SOURCE_ID,
    revision: overrides.revision ?? REVISION,
  };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });
  return { promise, resolve };
}

function abortNextPutInStore(storeName: string) {
  const originalPut = IDBObjectStore.prototype.put;
  let pending = true;
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey
  ) {
    const request =
      key === undefined ? originalPut.call(this, value) : originalPut.call(this, value, key);
    if (pending && this.name === storeName) {
      pending = false;
      request.addEventListener('success', () => this.transaction.abort(), { once: true });
    }
    return request;
  });
}

async function openUnlockDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('cynario-campaign-unlocks', 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readRememberedRecord(): Promise<Record<string, unknown> | undefined> {
  const db = await openUnlockDb();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('unlocks', 'readonly').objectStore('unlocks').get(SOURCE_URL);
      request.onsuccess = () => resolve(request.result as Record<string, unknown> | undefined);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function mutateRememberedRecord(
  mutate: (record: Record<string, unknown>) => Record<string, unknown>
): Promise<void> {
  const existing = await readRememberedRecord();
  if (!existing) throw new Error('missing remembered record');
  const db = await openUnlockDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('unlocks', 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.objectStore('unlocks').put(mutate(existing));
    });
  } finally {
    db.close();
  }
}

describe('remembered encrypted campaign capability', () => {
  it('returns a non-extractable root with the stored nonce as its generation token', async () => {
    expect(await rememberCampaignUnlock({ ...binding(), rootKey: rootKey() })).toBe(true);

    const stored = await readRememberedRecord();
    const restored = await restoreRememberedCampaignUnlock(binding());
    expect(restored).not.toBeNull();
    expect(restored?.rootKey.type).toBe('secret');
    expect(restored?.rootKey.extractable).toBe(false);
    expect(restored?.rootKey.algorithm.name).toBe('HKDF');
    expect(restored?.rootKey.usages).toEqual(['deriveKey']);
    expect(new Uint8Array(restored!.token)).toEqual(new Uint8Array(stored!.nonce as ArrayBuffer));
  });

  it('restores the unchanged legacy record wire shape without a migration field', async () => {
    expect(await rememberCampaignUnlock({ ...binding(), rootKey: rootKey() })).toBe(true);
    const stored = await readRememberedRecord();

    expect(Object.keys(stored!).sort()).toEqual(
      ['ciphertext', 'createdAt', 'format', 'nonce', 'revision', 'sourceId', 'sourceUrl'].sort()
    );
    expect(stored).not.toHaveProperty('token');
    await expect(restoreRememberedCampaignUnlock(binding())).resolves.not.toBeNull();
  });

  it('serializes first-use device-key creation and returns the committed winner to both callers', async () => {
    const generateKey = crypto.subtle.generateKey.bind(crypto.subtle);
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    const firstCandidate = await generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    const secondCandidate = await generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    if (!(firstCandidate instanceof CryptoKey) || !(secondCandidate instanceof CryptoKey)) {
      throw new Error('missing candidate keys');
    }

    const releaseFirstGeneration = deferred<CryptoKey>();
    const secondGenerationStarted = deferred<void>();
    const firstEncryptionStarted = deferred<void>();
    const releaseFirstEncryption = deferred<void>();
    const secondEncryptionStarted = deferred<void>();
    let generationCount = 0;
    let encryptionCount = 0;
    const generationSpy = vi.spyOn(crypto.subtle, 'generateKey').mockImplementation(async () => {
      generationCount += 1;
      if (generationCount === 1) return releaseFirstGeneration.promise;
      if (generationCount === 2) {
        secondGenerationStarted.resolve();
        return secondCandidate;
      }
      throw new Error('unexpected device-key generation');
    });
    const encryptionSpy = vi
      .spyOn(crypto.subtle, 'encrypt')
      .mockImplementation(async (algorithm, key, data) => {
        encryptionCount += 1;
        if (encryptionCount === 1) {
          firstEncryptionStarted.resolve();
          await releaseFirstEncryption.promise;
        } else if (encryptionCount === 2) {
          secondEncryptionStarted.resolve();
        } else {
          throw new Error('unexpected remembered-root encryption');
        }
        return encrypt(algorithm, key, data);
      });

    try {
      const firstRemember = rememberCampaignUnlock({ ...binding(), rootKey: rootKey(1) });
      const secondRemember = rememberCampaignUnlock({ ...binding(), rootKey: rootKey(9) });

      await secondGenerationStarted.promise;
      await firstEncryptionStarted.promise;
      releaseFirstGeneration.resolve(firstCandidate);
      await secondEncryptionStarted.promise;

      await expect(firstRemember).resolves.toBe(true);
      await expect(restoreRememberedCampaignUnlock(binding())).resolves.not.toBeNull();

      releaseFirstEncryption.resolve();
      await expect(secondRemember).resolves.toBe(true);
      await expect(restoreRememberedCampaignUnlock(binding())).resolves.not.toBeNull();
    } finally {
      releaseFirstGeneration.resolve(firstCandidate);
      releaseFirstEncryption.resolve();
      generationSpy.mockRestore();
      encryptionSpy.mockRestore();
    }
  });

  it('does not encrypt or report success when the new device-key transaction aborts', async () => {
    const putSpy = abortNextPutInStore('device-keys');
    const encryptionSpy = vi.spyOn(crypto.subtle, 'encrypt');
    try {
      await expect(rememberCampaignUnlock({ ...binding(), rootKey: rootKey() })).resolves.toBe(
        false
      );
      expect(encryptionSpy).not.toHaveBeenCalled();
      await expect(restoreRememberedCampaignUnlock(binding())).resolves.toBeNull();
    } finally {
      putSpy.mockRestore();
      encryptionSpy.mockRestore();
    }
  });

  it('does not report success when the wrapped-root transaction aborts after its put succeeds', async () => {
    const putSpy = abortNextPutInStore('unlocks');
    try {
      await expect(rememberCampaignUnlock({ ...binding(), rootKey: rootKey() })).resolves.toBe(
        false
      );
      await expect(restoreRememberedCampaignUnlock(binding())).resolves.toBeNull();
    } finally {
      putSpy.mockRestore();
    }
  });

  it('compare-deletes only the exact restored generation', async () => {
    expect(await rememberCampaignUnlock({ ...binding(), rootKey: rootKey(1) })).toBe(true);
    const first = await restoreRememberedCampaignUnlock(binding());
    expect(first).not.toBeNull();

    expect(await rememberCampaignUnlock({ ...binding(), rootKey: rootKey(9) })).toBe(true);
    expect(await deleteRememberedCampaignUnlockIfTokenMatches(SOURCE_URL, first!.token)).toBe(
      false
    );
    const second = await restoreRememberedCampaignUnlock(binding());
    expect(second).not.toBeNull();
    expect(new Uint8Array(second!.token)).not.toEqual(new Uint8Array(first!.token));

    expect(await deleteRememberedCampaignUnlockIfTokenMatches(SOURCE_URL, second!.token)).toBe(
      true
    );
    await expect(restoreRememberedCampaignUnlock(binding())).resolves.toBeNull();
  });

  it('forgets the wrapped unlock independently and leaves future writes usable', async () => {
    expect(await rememberCampaignUnlock({ ...binding(), rootKey: rootKey() })).toBe(true);
    expect(await forgetCampaignUnlock(SOURCE_URL)).toBe(true);
    expect(await restoreRememberedCampaignUnlock(binding())).toBeNull();

    expect(await rememberCampaignUnlock({ ...binding(), rootKey: rootKey(9) })).toBe(true);
    expect(await restoreRememberedCampaignUnlock(binding())).not.toBeNull();
  });

  it.each([{ sourceId: 'different.source' }, { revision: '2026-07-r2' }])(
    'rejects and removes a remembered capability with mismatched binding: %o',
    async (override) => {
      expect(await rememberCampaignUnlock({ ...binding(), rootKey: rootKey() })).toBe(true);
      expect(await restoreRememberedCampaignUnlock(binding(override))).toBeNull();
      expect(await restoreRememberedCampaignUnlock(binding())).toBeNull();
    }
  );

  it('rejects and removes tampered wrapped root ciphertext', async () => {
    expect(await rememberCampaignUnlock({ ...binding(), rootKey: rootKey() })).toBe(true);
    await mutateRememberedRecord((record) => {
      const ciphertext = new Uint8Array(record.ciphertext as ArrayBuffer);
      ciphertext[ciphertext.length - 1] ^= 1;
      return { ...record, ciphertext: ciphertext.buffer };
    });

    expect(await restoreRememberedCampaignUnlock(binding())).toBeNull();
    expect(await restoreRememberedCampaignUnlock(binding())).toBeNull();
  });

  it('fails closed and gracefully when IndexedDB is unavailable', async () => {
    globals.indexedDB = undefined;
    expect(await rememberCampaignUnlock({ ...binding(), rootKey: rootKey() })).toBe(false);
    expect(await restoreRememberedCampaignUnlock(binding())).toBeNull();
    expect(await forgetCampaignUnlock(SOURCE_URL)).toBe(false);
  });
});
