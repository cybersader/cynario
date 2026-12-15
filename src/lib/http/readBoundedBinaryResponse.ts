export interface BoundedBinaryResponseLimits {
  /** Maximum decoded body bytes accepted from the response stream. */
  maxBytes: number;
  /** When set, the streamed body and any Content-Length must match exactly. */
  expectedBytes?: number;
}

export type BoundedBinaryResponseErrorCode =
  | 'invalid-content-length'
  | 'byte-limit-exceeded'
  | 'byte-length-mismatch'
  | 'body-read-failed';

interface BoundedBinaryResponseErrorDetails {
  limit?: number;
  expected?: number;
  actual?: number;
  cause?: unknown;
}

/** A context-free binary response failure callers can map to their own UI. */
export class BoundedBinaryResponseError extends Error {
  readonly name = 'BoundedBinaryResponseError';
  readonly limit?: number;
  readonly expected?: number;
  readonly actual?: number;
  override readonly cause?: unknown;

  constructor(
    readonly code: BoundedBinaryResponseErrorCode,
    message: string,
    details: BoundedBinaryResponseErrorDetails = {}
  ) {
    super(message);
    this.limit = details.limit;
    this.expected = details.expected;
    this.actual = details.actual;
    this.cause = details.cause;
  }
}

/**
 * Read exact binary response bytes without ever collecting more than maxBytes.
 *
 * Content-Length is only an early rejection signal. The rolling streamed count
 * remains authoritative, and expectedBytes (when supplied by an authenticated
 * descriptor) is enforced both against the header and the completed body.
 */
export async function readBoundedBinaryResponse(
  response: Response,
  limits: BoundedBinaryResponseLimits
): Promise<Uint8Array> {
  assertLimit('maxBytes', limits.maxBytes);
  if (limits.expectedBytes !== undefined) {
    assertLimit('expectedBytes', limits.expectedBytes);
    if (limits.expectedBytes > limits.maxBytes) {
      throw new TypeError('expectedBytes cannot exceed maxBytes.');
    }
  }

  const contentLength = response.headers.get('content-length');
  if (contentLength !== null) {
    const declaredBytes = parseContentLength(contentLength);
    if (declaredBytes === null) {
      const error = new BoundedBinaryResponseError(
        'invalid-content-length',
        'Response has an invalid Content-Length header.'
      );
      await cancelBody(response.body, error);
      throw error;
    }
    if (declaredBytes > limits.maxBytes) {
      const error = byteLimitError(limits.maxBytes, declaredBytes);
      await cancelBody(response.body, error);
      throw error;
    }
    if (limits.expectedBytes !== undefined && declaredBytes !== limits.expectedBytes) {
      const error = lengthMismatchError(limits.expectedBytes, declaredBytes);
      await cancelBody(response.body, error);
      throw error;
    }
  }

  const bytes = await collectBytes(response.body, limits.maxBytes);
  if (limits.expectedBytes !== undefined && bytes.byteLength !== limits.expectedBytes) {
    throw lengthMismatchError(limits.expectedBytes, bytes.byteLength);
  }
  return bytes;
}

function assertLimit(name: keyof BoundedBinaryResponseLimits, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${name} must be a non-negative safe integer.`);
  }
}

function parseContentLength(value: string): number | null {
  const normalized = value.trim();
  if (!/^\d+$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

async function collectBytes(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number
): Promise<Uint8Array> {
  if (!body) return new Uint8Array();

  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = body.getReader();
  } catch (cause) {
    throw bodyReadError(cause);
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const result = await reader.read().catch((cause: unknown) => {
        throw bodyReadError(cause);
      });
      if (result.done) break;

      const chunkBytes = result.value.byteLength;
      if (chunkBytes > maxBytes - totalBytes) {
        const error = byteLimitError(maxBytes, totalBytes + chunkBytes);
        try {
          await reader.cancel(error);
        } catch {
          // Preserve the useful size failure if cancellation itself fails.
        }
        throw error;
      }
      if (chunkBytes > 0) {
        chunks.push(result.value);
        totalBytes += chunkBytes;
      }
    }
  } finally {
    reader.releaseLock();
  }

  const collected = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    collected.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return collected;
}

async function cancelBody(
  body: ReadableStream<Uint8Array> | null,
  reason: BoundedBinaryResponseError
): Promise<void> {
  if (!body) return;
  try {
    await body.cancel(reason);
  } catch {
    // The typed validation error is more useful than a cancellation failure.
  }
}

function byteLimitError(limit: number, actual: number): BoundedBinaryResponseError {
  return new BoundedBinaryResponseError(
    'byte-limit-exceeded',
    `Response body exceeds byte limit of ${limit}.`,
    { limit, actual }
  );
}

function lengthMismatchError(expected: number, actual: number): BoundedBinaryResponseError {
  return new BoundedBinaryResponseError(
    'byte-length-mismatch',
    `Response body length does not match the declared object size of ${expected}.`,
    { expected, actual }
  );
}

function bodyReadError(cause: unknown): BoundedBinaryResponseError {
  return new BoundedBinaryResponseError('body-read-failed', 'Failed to read response body.', {
    cause,
  });
}
