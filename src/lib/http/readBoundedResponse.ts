export interface BoundedResponseLimits {
  /** Maximum decoded body bytes collected from the response stream. */
  maxBytes: number;
  /** Maximum UTF-16 code units allowed after strict UTF-8 decoding. */
  maxChars: number;
}

export type BoundedResponseErrorCode =
  | 'invalid-content-length'
  | 'byte-limit-exceeded'
  | 'body-read-failed'
  | 'invalid-utf8'
  | 'character-limit-exceeded';

interface BoundedResponseErrorDetails {
  limit?: number;
  actual?: number;
  cause?: unknown;
}

/** A context-free failure that callers can map to their own UI or fallback policy. */
export class BoundedResponseError extends Error {
  readonly name = 'BoundedResponseError';
  readonly limit?: number;
  readonly actual?: number;
  override readonly cause?: unknown;

  constructor(
    readonly code: BoundedResponseErrorCode,
    message: string,
    details: BoundedResponseErrorDetails = {}
  ) {
    super(message);
    this.limit = details.limit;
    this.actual = details.actual;
    this.cause = details.cause;
  }
}

/**
 * Read a response as strict UTF-8 without collecting more than maxBytes of body data.
 *
 * Content-Length is an early rejection signal only. The streamed byte count is
 * always authoritative because the header may be absent, stale, deceptive, or
 * describe an encoded transfer rather than the decoded response body.
 */
export async function readBoundedResponseText(
  response: Response,
  limits: BoundedResponseLimits
): Promise<string> {
  return (await readBoundedResponse(response, limits)).text;
}

/** Keep the exact bytes for integrity checks: UTF-8 decoding can consume a leading BOM. */
export async function readBoundedResponse(
  response: Response,
  limits: BoundedResponseLimits
): Promise<{ bytes: Uint8Array<ArrayBuffer>; text: string }> {
  assertLimit('maxBytes', limits.maxBytes);
  assertLimit('maxChars', limits.maxChars);

  const contentLength = response.headers.get('content-length');
  if (contentLength !== null) {
    const declaredBytes = parseContentLength(contentLength);
    if (declaredBytes === null) {
      const error = new BoundedResponseError(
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
  }

  const bytes = await collectBytes(response.body, limits.maxBytes);

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (cause) {
    throw new BoundedResponseError('invalid-utf8', 'Response body is not valid UTF-8.', {
      cause,
    });
  }

  if (text.length > limits.maxChars) {
    throw new BoundedResponseError(
      'character-limit-exceeded',
      `Response text exceeds character limit of ${limits.maxChars}.`,
      { limit: limits.maxChars, actual: text.length }
    );
  }

  return { bytes, text };
}

function assertLimit(name: keyof BoundedResponseLimits, value: number): void {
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
): Promise<Uint8Array<ArrayBuffer>> {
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
          // Preserve the useful size error if the source rejects cancellation.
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
  reason: BoundedResponseError
): Promise<void> {
  if (!body) return;
  try {
    await body.cancel(reason);
  } catch {
    // The typed validation error is more useful than a cancellation failure.
  }
}

function byteLimitError(limit: number, actual: number): BoundedResponseError {
  return new BoundedResponseError(
    'byte-limit-exceeded',
    `Response body exceeds byte limit of ${limit}.`,
    { limit, actual }
  );
}

function bodyReadError(cause: unknown): BoundedResponseError {
  return new BoundedResponseError('body-read-failed', 'Failed to read response body.', { cause });
}
