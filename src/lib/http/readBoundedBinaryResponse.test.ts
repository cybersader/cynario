import { describe, expect, it, vi } from 'vitest';
import { BoundedBinaryResponseError, readBoundedBinaryResponse } from './readBoundedBinaryResponse';

function streamResponse(
  chunks: Uint8Array[],
  options: {
    contentLength?: string;
    onCancel?: (reason: unknown) => void;
    onPull?: () => void;
  } = {}
): Response {
  let index = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        options.onPull?.();
        if (index < chunks.length) controller.enqueue(chunks[index++]);
        else controller.close();
      },
      cancel(reason) {
        options.onCancel?.(reason);
      },
    },
    { highWaterMark: 0 }
  );
  const headers = new Headers();
  if (options.contentLength !== undefined) headers.set('content-length', options.contentLength);
  return new Response(body, { headers });
}

describe('readBoundedBinaryResponse', () => {
  it('collects exact binary bytes from a chunked response', async () => {
    const bytes = await readBoundedBinaryResponse(
      streamResponse([new Uint8Array([0, 1]), new Uint8Array([2, 255])]),
      { maxBytes: 4, expectedBytes: 4 }
    );
    expect(bytes).toEqual(new Uint8Array([0, 1, 2, 255]));
  });

  it('rejects an oversized Content-Length before pulling and cancels the body', async () => {
    const onPull = vi.fn();
    const onCancel = vi.fn();
    const response = streamResponse([new Uint8Array([1])], {
      contentLength: '100',
      onPull,
      onCancel,
    });

    await expect(
      readBoundedBinaryResponse(response, { maxBytes: 10, expectedBytes: 10 })
    ).rejects.toMatchObject({ code: 'byte-limit-exceeded', limit: 10, actual: 100 });
    expect(onPull).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('rejects a declared length that disagrees with the authenticated descriptor', async () => {
    const onPull = vi.fn();
    const onCancel = vi.fn();
    const response = streamResponse([new Uint8Array(8)], {
      contentLength: '8',
      onPull,
      onCancel,
    });

    await expect(
      readBoundedBinaryResponse(response, { maxBytes: 10, expectedBytes: 10 })
    ).rejects.toMatchObject({ code: 'byte-length-mismatch', expected: 10, actual: 8 });
    expect(onPull).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('enforces the rolling cap and cancels when Content-Length is absent or deceptive', async () => {
    const onCancel = vi.fn();
    await expect(
      readBoundedBinaryResponse(
        streamResponse([new Uint8Array(3), new Uint8Array(3)], {
          contentLength: '1',
          onCancel,
        }),
        { maxBytes: 5 }
      )
    ).rejects.toMatchObject({ code: 'byte-limit-exceeded', limit: 5, actual: 6 });
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('requires the completed stream to match the exact declared object size', async () => {
    await expect(
      readBoundedBinaryResponse(streamResponse([new Uint8Array(3)]), {
        maxBytes: 5,
        expectedBytes: 4,
      })
    ).rejects.toMatchObject({ code: 'byte-length-mismatch', expected: 4, actual: 3 });
  });

  it.each(['-1', '1.5', 'not-a-number', '9007199254740992'])(
    'rejects malformed Content-Length %j',
    async (contentLength) => {
      await expect(
        readBoundedBinaryResponse(streamResponse([], { contentLength }), { maxBytes: 10 })
      ).rejects.toMatchObject({ code: 'invalid-content-length' });
    }
  );

  it('wraps stream read failures and locked bodies', async () => {
    const cause = new Error('socket failed');
    const response = new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.error(cause);
        },
      })
    );
    await expect(readBoundedBinaryResponse(response, { maxBytes: 10 })).rejects.toMatchObject({
      code: 'body-read-failed',
      cause,
    });

    const locked = streamResponse([new Uint8Array([1])]);
    const reader = locked.body?.getReader();
    try {
      await expect(readBoundedBinaryResponse(locked, { maxBytes: 10 })).rejects.toMatchObject({
        code: 'body-read-failed',
      });
    } finally {
      reader?.releaseLock();
    }
  });

  it('validates limit configuration and exports a typed error', async () => {
    await expect(
      readBoundedBinaryResponse(new Response(null), { maxBytes: 3, expectedBytes: 4 })
    ).rejects.toThrow(TypeError);
    const error = new BoundedBinaryResponseError('byte-length-mismatch', 'bad');
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe('byte-length-mismatch');
  });
});
