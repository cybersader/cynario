import { describe, expect, it, vi } from 'vitest';
import {
  ARGON2_OUTPUT_BYTES,
  DEFAULT_ARGON2ID_PARAMETERS,
  assertMarketplaceArgon2idParameters,
  createMarketplaceCryptoWorkerDeriver,
  deriveArgon2idHashWasm,
  handleMarketplaceCryptoWorkerRequest,
  normalizeMarketplacePassphrase,
  type MarketplaceCryptoWorkerRequest,
  type MarketplaceCryptoWorkerResponse,
} from './encryptedMarketplaceArgon2';

function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

class ProtocolWorker {
  readonly messageListeners = new Set<(event: { data: unknown }) => void>();
  readonly errorListeners = new Set<(event: { preventDefault?: () => void }) => void>();
  readonly messageErrorListeners = new Set<(event: { preventDefault?: () => void }) => void>();

  postMessage(message: MarketplaceCryptoWorkerRequest): void {
    void handleMarketplaceCryptoWorkerRequest(message, async ({ passphrase, salt }) => {
      const input = new Uint8Array(
        normalizeMarketplacePassphrase(passphrase).byteLength + salt.byteLength
      );
      input.set(normalizeMarketplacePassphrase(passphrase));
      input.set(salt, normalizeMarketplacePassphrase(passphrase).byteLength);
      const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(input).buffer);
      return new Uint8Array(digest);
    }).then((response) => {
      for (const listener of this.messageListeners) listener({ data: response });
    });
  }

  addEventListener(
    type: 'message' | 'error' | 'messageerror',
    listener:
      | ((event: { data: unknown }) => void)
      | ((event: { preventDefault?: () => void }) => void)
  ): void {
    if (type === 'message')
      this.messageListeners.add(listener as (event: { data: unknown }) => void);
    else if (type === 'error') this.errorListeners.add(listener as () => void);
    else this.messageErrorListeners.add(listener as () => void);
  }

  removeEventListener(
    type: 'message' | 'error' | 'messageerror',
    listener:
      | ((event: { data: unknown }) => void)
      | ((event: { preventDefault?: () => void }) => void)
  ): void {
    if (type === 'message')
      this.messageListeners.delete(listener as (event: { data: unknown }) => void);
    else if (type === 'error') this.errorListeners.delete(listener as () => void);
    else this.messageErrorListeners.delete(listener as () => void);
  }
}

class SilentWorker extends ProtocolWorker {
  override postMessage(_message: MarketplaceCryptoWorkerRequest): void {
    // Deliberately never responds.
  }

  emitError(type: 'error' | 'messageerror'): void {
    const listeners = type === 'error' ? this.errorListeners : this.messageErrorListeners;
    for (const listener of listeners) listener({ preventDefault: vi.fn() });
  }
}

describe('encrypted marketplace Argon2id adapter', () => {
  it('normalizes passphrases to UTF-8 NFC without trimming', () => {
    expect(normalizeMarketplacePassphrase('Café')).toEqual(normalizeMarketplacePassphrase('Café'));
    expect(normalizeMarketplacePassphrase(' passphrase ')).not.toEqual(
      normalizeMarketplacePassphrase('passphrase')
    );
    expect(new TextDecoder().decode(normalizeMarketplacePassphrase(' passphrase '))).toBe(
      ' passphrase '
    );
  });

  it('matches the published Argon2id v1.3 known-answer vector', async () => {
    const derived = await deriveArgon2idHashWasm(
      {
        passphrase: 'password',
        salt: new TextEncoder().encode('somesalt'),
        parameters: {
          version: 19,
          memoryKiB: 65536,
          iterations: 2,
          parallelism: 1,
          hashLength: 32,
        },
      },
      { allowNonMarketplaceSalt: true }
    );

    expect(hex(derived)).toBe('09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7');
  }, 30_000);

  it.each([
    { memoryKiB: 19 * 1024 - 1 },
    { memoryKiB: 128 * 1024 + 1 },
    { iterations: 1 },
    { iterations: 7 },
    { parallelism: 0 },
    { parallelism: 5 },
    { version: 16 },
    { hashLength: 31 },
  ])('rejects hostile marketplace parameters before derivation: %o', (override) => {
    expect(() =>
      assertMarketplaceArgon2idParameters({
        ...DEFAULT_ARGON2ID_PARAMETERS,
        ...override,
      } as typeof DEFAULT_ARGON2ID_PARAMETERS)
    ).toThrow();
  });

  it('validates the Worker protocol before invoking Argon2id', async () => {
    const derive = vi.fn(async () => new Uint8Array(ARGON2_OUTPUT_BYTES));
    const response = await handleMarketplaceCryptoWorkerRequest(
      {
        type: 'derive-argon2id',
        requestId: 'request-1',
        passphrase: 'secret',
        salt: new ArrayBuffer(15),
        parameters: DEFAULT_ARGON2ID_PARAMETERS,
      },
      derive
    );

    expect(response).toEqual({
      type: 'derive-argon2id-error',
      requestId: 'request-1',
      code: 'invalid-request',
    });
    expect(derive).not.toHaveBeenCalled();
  });

  it('returns only a generic error code when Worker derivation fails', async () => {
    const response = await handleMarketplaceCryptoWorkerRequest(
      {
        type: 'derive-argon2id',
        requestId: 'request-2',
        passphrase: 'not echoed',
        salt: new Uint8Array(16).buffer,
        parameters: DEFAULT_ARGON2ID_PARAMETERS,
      },
      async () => {
        throw new Error('sensitive internal details');
      }
    );

    expect(response).toEqual({
      type: 'derive-argon2id-error',
      requestId: 'request-2',
      code: 'derivation-failed',
    });
    expect(JSON.stringify(response)).not.toContain('not echoed');
    expect(JSON.stringify(response)).not.toContain('sensitive internal details');
  });

  it('round-trips the injectable Worker client protocol', async () => {
    const worker = new ProtocolWorker();
    const derive = createMarketplaceCryptoWorkerDeriver(worker);
    const key = await derive({
      passphrase: 'workér passphrase',
      salt: new Uint8Array(16).fill(7),
      parameters: DEFAULT_ARGON2ID_PARAMETERS,
    });

    expect(key).toHaveLength(ARGON2_OUTPUT_BYTES);
    expect(key.some((byte) => byte !== 0)).toBe(true);
  });

  it('produces a transferable success response with a detached copy boundary', async () => {
    const key = new Uint8Array(ARGON2_OUTPUT_BYTES).fill(9);
    const response: MarketplaceCryptoWorkerResponse = await handleMarketplaceCryptoWorkerRequest(
      {
        type: 'derive-argon2id',
        requestId: 'request-3',
        passphrase: 'secret',
        salt: new Uint8Array(16).buffer,
        parameters: DEFAULT_ARGON2ID_PARAMETERS,
      },
      async () => key
    );

    expect(response.type).toBe('derive-argon2id-result');
    if (response.type !== 'derive-argon2id-result') throw new Error('Expected success');
    key.fill(0);
    expect(new Uint8Array(response.key)).toEqual(new Uint8Array(ARGON2_OUTPUT_BYTES).fill(9));
  });

  it.each(['error', 'messageerror'] as const)(
    'rejects on Worker %s and removes every listener',
    async (type) => {
      const worker = new SilentWorker();
      const derive = createMarketplaceCryptoWorkerDeriver(worker, { timeoutMs: 1_000 });
      const pending = derive({
        passphrase: 'secret',
        salt: new Uint8Array(16),
        parameters: DEFAULT_ARGON2ID_PARAMETERS,
      });
      worker.emitError(type);
      await expect(pending).rejects.toThrow('Argon2id derivation failed');
      expect(worker.messageListeners.size).toBe(0);
      expect(worker.errorListeners.size).toBe(0);
      expect(worker.messageErrorListeners.size).toBe(0);
    }
  );

  it('rejects postMessage failures and cleans up listeners', async () => {
    const worker = new SilentWorker();
    worker.postMessage = () => {
      throw new Error('structured clone failed');
    };
    const derive = createMarketplaceCryptoWorkerDeriver(worker, { timeoutMs: 1_000 });
    await expect(
      derive({
        passphrase: 'secret',
        salt: new Uint8Array(16),
        parameters: DEFAULT_ARGON2ID_PARAMETERS,
      })
    ).rejects.toThrow('Argon2id derivation failed');
    expect(worker.messageListeners.size).toBe(0);
    expect(worker.errorListeners.size).toBe(0);
    expect(worker.messageErrorListeners.size).toBe(0);
  });

  it('times out conservatively and cleans up listeners', async () => {
    vi.useFakeTimers();
    try {
      const worker = new SilentWorker();
      const derive = createMarketplaceCryptoWorkerDeriver(worker, { timeoutMs: 25 });
      const pending = derive({
        passphrase: 'secret',
        salt: new Uint8Array(16),
        parameters: DEFAULT_ARGON2ID_PARAMETERS,
      });
      const rejection = expect(pending).rejects.toThrow('Argon2id derivation failed');
      await vi.advanceTimersByTimeAsync(25);
      await rejection;
      expect(worker.messageListeners.size).toBe(0);
      expect(worker.errorListeners.size).toBe(0);
      expect(worker.messageErrorListeners.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
