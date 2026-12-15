import { argon2id } from 'hash-wasm';

export const ARGON2_VERSION_13 = 19 as const;
export const ARGON2_MIN_MEMORY_KIB = 19 * 1024;
export const ARGON2_MAX_MEMORY_KIB = 128 * 1024;
export const ARGON2_MIN_ITERATIONS = 2;
export const ARGON2_MAX_ITERATIONS = 6;
export const ARGON2_MIN_PARALLELISM = 1;
export const ARGON2_MAX_PARALLELISM = 4;
export const ARGON2_OUTPUT_BYTES = 32;
export const ARGON2_SALT_BYTES = 16;

export interface Argon2idParameters {
  version: typeof ARGON2_VERSION_13;
  memoryKiB: number;
  iterations: number;
  parallelism: number;
  hashLength: typeof ARGON2_OUTPUT_BYTES;
}

export interface Argon2idDeriveInput {
  passphrase: string;
  salt: Uint8Array;
  parameters: Argon2idParameters;
}

export type Argon2idDeriver = (input: Argon2idDeriveInput) => Promise<Uint8Array>;

export const DEFAULT_ARGON2ID_PARAMETERS: Argon2idParameters = Object.freeze({
  version: ARGON2_VERSION_13,
  memoryKiB: 64 * 1024,
  iterations: 3,
  parallelism: 1,
  hashLength: ARGON2_OUTPUT_BYTES,
});

export class Argon2idParameterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Argon2idParameterError';
  }
}

export function normalizeMarketplacePassphrase(passphrase: string): Uint8Array {
  if (typeof passphrase !== 'string') {
    throw new TypeError('Passphrase must be a string');
  }
  return new TextEncoder().encode(passphrase.normalize('NFC'));
}

export function assertMarketplaceArgon2idParameters(
  parameters: Argon2idParameters
): Argon2idParameters {
  if (!parameters || typeof parameters !== 'object') {
    throw new Argon2idParameterError('Argon2id parameters are required');
  }
  if (parameters.version !== ARGON2_VERSION_13) {
    throw new Argon2idParameterError('Unsupported Argon2 version');
  }
  assertIntegerRange(
    parameters.memoryKiB,
    ARGON2_MIN_MEMORY_KIB,
    ARGON2_MAX_MEMORY_KIB,
    'memoryKiB'
  );
  assertIntegerRange(
    parameters.iterations,
    ARGON2_MIN_ITERATIONS,
    ARGON2_MAX_ITERATIONS,
    'iterations'
  );
  assertIntegerRange(
    parameters.parallelism,
    ARGON2_MIN_PARALLELISM,
    ARGON2_MAX_PARALLELISM,
    'parallelism'
  );
  if (parameters.hashLength !== ARGON2_OUTPUT_BYTES) {
    throw new Argon2idParameterError(`hashLength must be ${ARGON2_OUTPUT_BYTES}`);
  }
  return parameters;
}

export function assertMarketplaceArgon2idInput(input: Argon2idDeriveInput): void {
  if (!input || typeof input !== 'object') {
    throw new Argon2idParameterError('Argon2id input is required');
  }
  normalizeMarketplacePassphrase(input.passphrase);
  if (!isUint8Array(input.salt) || input.salt.byteLength !== ARGON2_SALT_BYTES) {
    throw new Argon2idParameterError(`Argon2id salt must be ${ARGON2_SALT_BYTES} bytes`);
  }
  assertMarketplaceArgon2idParameters(input.parameters);
}

/**
 * The locally bundled hash-wasm boundary. Callers that process marketplace
 * passwords should invoke this through the Worker protocol below, not directly
 * on the browser main thread. It is exported separately for publishers and
 * deterministic adapter tests.
 */
export async function deriveArgon2idHashWasm(
  input: Argon2idDeriveInput,
  options: { allowNonMarketplaceSalt?: boolean; secret?: Uint8Array } = {}
): Promise<Uint8Array> {
  normalizeMarketplacePassphrase(input.passphrase);
  assertMarketplaceArgon2idParameters(input.parameters);
  if (options.allowNonMarketplaceSalt) {
    if (!isUint8Array(input.salt) || input.salt.byteLength < 8) {
      throw new Argon2idParameterError('Argon2id salt must be at least 8 bytes');
    }
  } else {
    assertMarketplaceArgon2idInput(input);
  }

  const password = normalizeMarketplacePassphrase(input.passphrase);
  try {
    const result = await argon2id({
      password,
      salt: input.salt,
      secret: options.secret,
      iterations: input.parameters.iterations,
      parallelism: input.parameters.parallelism,
      memorySize: input.parameters.memoryKiB,
      hashLength: input.parameters.hashLength,
      outputType: 'binary',
    });

    if (!isUint8Array(result) || result.byteLength !== input.parameters.hashLength) {
      throw new Error('Argon2id returned an invalid key');
    }
    return new Uint8Array(result);
  } finally {
    password.fill(0);
  }
}

export interface MarketplaceCryptoWorkerRequest {
  type: 'derive-argon2id';
  requestId: string;
  passphrase: string;
  salt: ArrayBuffer;
  parameters: Argon2idParameters;
}

export type MarketplaceCryptoWorkerResponse =
  | {
      type: 'derive-argon2id-result';
      requestId: string;
      key: ArrayBuffer;
    }
  | {
      type: 'derive-argon2id-error';
      requestId: string;
      code: 'invalid-request' | 'derivation-failed';
    };

export async function handleMarketplaceCryptoWorkerRequest(
  message: unknown,
  derive: Argon2idDeriver = (input) => deriveArgon2idHashWasm(input)
): Promise<MarketplaceCryptoWorkerResponse> {
  const requestId = readRequestId(message);
  try {
    if (!isWorkerRequest(message)) {
      return { type: 'derive-argon2id-error', requestId, code: 'invalid-request' };
    }

    const input: Argon2idDeriveInput = {
      passphrase: message.passphrase,
      salt: new Uint8Array(message.salt),
      parameters: message.parameters,
    };
    assertMarketplaceArgon2idInput(input);
    const key = await derive(input);
    if (!isUint8Array(key) || key.byteLength !== ARGON2_OUTPUT_BYTES) {
      throw new Error('Invalid derived key');
    }
    const responseKey = copyArrayBuffer(key);
    key.fill(0);
    return {
      type: 'derive-argon2id-result',
      requestId: message.requestId,
      key: responseKey,
    };
  } catch (error) {
    return {
      type: 'derive-argon2id-error',
      requestId,
      code: error instanceof Argon2idParameterError ? 'invalid-request' : 'derivation-failed',
    };
  }
}

interface WorkerMessageEventLike {
  data: unknown;
}

interface WorkerErrorEventLike {
  preventDefault?: () => void;
}

export interface MarketplaceCryptoWorkerLike {
  postMessage(message: MarketplaceCryptoWorkerRequest, transfer: ArrayBuffer[]): void;
  addEventListener(type: 'message', listener: (event: WorkerMessageEventLike) => void): void;
  addEventListener(
    type: 'error' | 'messageerror',
    listener: (event: WorkerErrorEventLike) => void
  ): void;
  removeEventListener(type: 'message', listener: (event: WorkerMessageEventLike) => void): void;
  removeEventListener(
    type: 'error' | 'messageerror',
    listener: (event: WorkerErrorEventLike) => void
  ): void;
  terminate?: () => void;
}

export interface MarketplaceCryptoWorkerDeriverOptions {
  timeoutMs?: number;
}

export function createMarketplaceCryptoWorkerDeriver(
  worker: MarketplaceCryptoWorkerLike,
  options: MarketplaceCryptoWorkerDeriverOptions = {}
): Argon2idDeriver {
  const timeoutMs = options.timeoutMs ?? 60_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) {
    throw new TypeError('Worker timeout must be between 1 and 300000 milliseconds.');
  }

  return async (input) => {
    assertMarketplaceArgon2idInput(input);
    const requestId = crypto.randomUUID();
    const salt = copyArrayBuffer(input.salt);

    return await new Promise<Uint8Array>((resolve, reject) => {
      let settled = false;
      let timeout: ReturnType<typeof setTimeout> | undefined;

      const cleanup = (): void => {
        if (timeout !== undefined) clearTimeout(timeout);
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onWorkerFailure);
        worker.removeEventListener('messageerror', onWorkerFailure);
      };
      const fail = (): void => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Argon2id derivation failed'));
      };
      const onMessage = (event: WorkerMessageEventLike): void => {
        const response = event.data as Partial<MarketplaceCryptoWorkerResponse> | null;
        if (!response || response.requestId !== requestId) return;

        if (response.type === 'derive-argon2id-result' && isArrayBuffer(response.key)) {
          const key = new Uint8Array(response.key);
          if (key.byteLength === ARGON2_OUTPUT_BYTES) {
            const result = new Uint8Array(key);
            key.fill(0);
            settled = true;
            cleanup();
            resolve(result);
            return;
          }
        }
        fail();
      };
      const onWorkerFailure = (event: WorkerErrorEventLike): void => {
        event.preventDefault?.();
        fail();
      };

      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onWorkerFailure);
      worker.addEventListener('messageerror', onWorkerFailure);
      timeout = setTimeout(fail, timeoutMs);

      try {
        worker.postMessage(
          {
            type: 'derive-argon2id',
            requestId,
            passphrase: input.passphrase,
            salt,
            parameters: { ...input.parameters },
          },
          [salt]
        );
      } catch {
        fail();
      }
    });
  };
}

function isWorkerRequest(value: unknown): value is MarketplaceCryptoWorkerRequest {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<MarketplaceCryptoWorkerRequest>;
  return (
    candidate.type === 'derive-argon2id' &&
    typeof candidate.requestId === 'string' &&
    candidate.requestId.length > 0 &&
    candidate.requestId.length <= 128 &&
    typeof candidate.passphrase === 'string' &&
    isArrayBuffer(candidate.salt) &&
    !!candidate.parameters &&
    typeof candidate.parameters === 'object'
  );
}

function readRequestId(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const requestId = (value as { requestId?: unknown }).requestId;
  return typeof requestId === 'string' && requestId.length <= 128 ? requestId : '';
}

function assertIntegerRange(value: number, minimum: number, maximum: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Argon2idParameterError(`${name} is outside the supported range`);
  }
}

function isUint8Array(value: unknown): value is Uint8Array {
  return Object.prototype.toString.call(value) === '[object Uint8Array]';
}

function isArrayBuffer(value: unknown): value is ArrayBuffer {
  return Object.prototype.toString.call(value) === '[object ArrayBuffer]';
}

function copyArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return new Uint8Array(bytes).buffer;
}
