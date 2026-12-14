import { describe, expect, it, vi } from 'vitest';
import {
  BoundedResponseError,
  readBoundedResponseText,
  type BoundedResponseLimits,
} from './readBoundedResponse';

const encoder = new TextEncoder();
const DEFAULT_LIMITS: BoundedResponseLimits = { maxBytes: 64, maxChars: 64 };

interface StreamResponseOptions {
  contentLength?: string;
  onCancel?: (reason: unknown) => void | Promise<void>;
  onPull?: (pullCount: number) => void;
}

function streamResponse(chunks: Uint8Array[], options: StreamResponseOptions = {}): Response {
  let index = 0;
  let pullCount = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        pullCount += 1;
        options.onPull?.(pullCount);
        if (index < chunks.length) {
          controller.enqueue(chunks[index++]);
        } else {
          controller.close();
        }
      },
      cancel(reason) {
        return options.onCancel?.(reason);
      },
    },
    { highWaterMark: 0 }
  );

  const headers = new Headers();
  if (options.contentLength !== undefined) {
    headers.set('content-length', options.contentLength);
  }
  return new Response(body, { headers });
}

function bytes(text: string): Uint8Array {
  return encoder.encode(text);
}

describe('readBoundedResponseText', () => {
  it('collects a chunked response when Content-Length is absent', async () => {
    const encoded = bytes('A€B');
    const response = streamResponse([encoded.slice(0, 2), encoded.slice(2, 3), encoded.slice(3)]);

    await expect(readBoundedResponseText(response, DEFAULT_LIMITS)).resolves.toBe('A€B');
  });

  it('accepts a valid Content-Length at the byte limit', async () => {
    const response = streamResponse([bytes('1234')], { contentLength: '4' });

    await expect(readBoundedResponseText(response, { maxBytes: 4, maxChars: 4 })).resolves.toBe(
      '1234'
    );
  });

  it('treats a null body as empty text', async () => {
    const response = new Response(null);

    await expect(readBoundedResponseText(response, { maxBytes: 0, maxChars: 0 })).resolves.toBe('');
  });

  it('rejects and cancels before reading when Content-Length exceeds the byte limit', async () => {
    const onCancel = vi.fn();
    const onPull = vi.fn();
    const response = streamResponse([bytes('small')], {
      contentLength: '100',
      onCancel,
      onPull,
    });

    await expect(
      readBoundedResponseText(response, { maxBytes: 10, maxChars: 10 })
    ).rejects.toMatchObject({
      name: 'BoundedResponseError',
      code: 'byte-limit-exceeded',
      limit: 10,
      actual: 100,
    });
    expect(onPull).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onCancel.mock.calls[0][0]).toMatchObject({ code: 'byte-limit-exceeded' });
  });

  it.each(['-1', '1.5', '1, 2', 'not-a-number', '9007199254740992'])(
    'rejects malformed Content-Length %j with a typed error',
    async (contentLength) => {
      const onCancel = vi.fn();
      const response = streamResponse([bytes('ok')], { contentLength, onCancel });

      await expect(readBoundedResponseText(response, DEFAULT_LIMITS)).rejects.toMatchObject({
        name: 'BoundedResponseError',
        code: 'invalid-content-length',
      });
      expect(onCancel).toHaveBeenCalledOnce();
    }
  );

  it('does not trust a deceptively small Content-Length', async () => {
    const onCancel = vi.fn();
    const pulls: number[] = [];
    const response = streamResponse([bytes('1234'), bytes('5678'), bytes('unread')], {
      contentLength: '1',
      onCancel,
      onPull: (count) => pulls.push(count),
    });

    await expect(
      readBoundedResponseText(response, { maxBytes: 6, maxChars: 20 })
    ).rejects.toMatchObject({
      code: 'byte-limit-exceeded',
      limit: 6,
      actual: 8,
    });
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onCancel.mock.calls[0][0]).toMatchObject({ code: 'byte-limit-exceeded' });
    expect(pulls).toEqual([1, 2]);
  });

  it('enforces the rolling byte cap when Content-Length is absent', async () => {
    const onCancel = vi.fn();
    const response = streamResponse([bytes('12'), bytes('345')], { onCancel });

    await expect(
      readBoundedResponseText(response, { maxBytes: 4, maxChars: 20 })
    ).rejects.toMatchObject({
      code: 'byte-limit-exceeded',
      limit: 4,
      actual: 5,
    });
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('preserves the byte-limit error when stream cancellation rejects', async () => {
    const cancelFailure = new Error('cancel failed');
    const response = streamResponse([bytes('too large')], {
      onCancel: () => Promise.reject(cancelFailure),
    });

    await expect(
      readBoundedResponseText(response, { maxBytes: 2, maxChars: 20 })
    ).rejects.toMatchObject({
      code: 'byte-limit-exceeded',
      limit: 2,
      actual: 9,
    });
  });

  it('counts streamed bytes rather than decoded characters', async () => {
    const response = streamResponse([bytes('€')]);

    await expect(
      readBoundedResponseText(response, { maxBytes: 2, maxChars: 10 })
    ).rejects.toMatchObject({
      code: 'byte-limit-exceeded',
      limit: 2,
      actual: 3,
    });
  });

  it('does not require streamed bytes to equal an in-range Content-Length', async () => {
    const response = streamResponse([bytes('ok')], { contentLength: '10' });

    await expect(readBoundedResponseText(response, DEFAULT_LIMITS)).resolves.toBe('ok');
  });

  it('strictly rejects malformed UTF-8 after collecting the bytes', async () => {
    const response = streamResponse([new Uint8Array([0xc3, 0x28])]);

    await expect(readBoundedResponseText(response, DEFAULT_LIMITS)).rejects.toMatchObject({
      name: 'BoundedResponseError',
      code: 'invalid-utf8',
    });
  });

  it('accepts decoded text exactly at the character cap', async () => {
    const response = streamResponse([bytes('four')]);

    await expect(readBoundedResponseText(response, { maxBytes: 4, maxChars: 4 })).resolves.toBe(
      'four'
    );
  });

  it('enforces the post-decode character cap', async () => {
    const response = streamResponse([bytes('hello')]);

    await expect(
      readBoundedResponseText(response, { maxBytes: 5, maxChars: 4 })
    ).rejects.toMatchObject({
      code: 'character-limit-exceeded',
      limit: 4,
      actual: 5,
    });
  });

  it('defines the character cap in JavaScript UTF-16 code units', async () => {
    await expect(
      readBoundedResponseText(streamResponse([bytes('😀')]), {
        maxBytes: 4,
        maxChars: 2,
      })
    ).resolves.toBe('😀');

    await expect(
      readBoundedResponseText(streamResponse([bytes('😀')]), {
        maxBytes: 4,
        maxChars: 1,
      })
    ).rejects.toMatchObject({
      code: 'character-limit-exceeded',
      limit: 1,
      actual: 2,
    });
  });

  it('wraps a response stream read failure and preserves its cause', async () => {
    const cause = new Error('socket reset');
    let pullCount = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pullCount += 1;
        if (pullCount === 1) {
          controller.enqueue(bytes('partial'));
        } else {
          controller.error(cause);
        }
      },
    });

    await expect(readBoundedResponseText(new Response(body), DEFAULT_LIMITS)).rejects.toMatchObject(
      {
        name: 'BoundedResponseError',
        code: 'body-read-failed',
        cause,
      }
    );
  });

  it('returns a typed read failure when the response body is already locked', async () => {
    const response = streamResponse([bytes('locked')]);
    const lock = response.body?.getReader();

    try {
      await expect(readBoundedResponseText(response, DEFAULT_LIMITS)).rejects.toMatchObject({
        name: 'BoundedResponseError',
        code: 'body-read-failed',
      });
    } finally {
      lock?.releaseLock();
    }
  });

  it.each([
    ['maxBytes', -1],
    ['maxBytes', 1.5],
    ['maxBytes', Number.POSITIVE_INFINITY],
    ['maxChars', -1],
    ['maxChars', 1.5],
    ['maxChars', Number.NaN],
  ] as const)('rejects invalid %s configuration values', async (field, value) => {
    const limits = { ...DEFAULT_LIMITS, [field]: value };

    await expect(readBoundedResponseText(new Response(null), limits)).rejects.toThrow(TypeError);
  });

  it('exports errors that callers can narrow by class and code', () => {
    const error = new BoundedResponseError('invalid-utf8', 'bad input');

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(BoundedResponseError);
    expect(error.name).toBe('BoundedResponseError');
    expect(error.code).toBe('invalid-utf8');
    expect(error.message).toBe('bad input');
  });
});
