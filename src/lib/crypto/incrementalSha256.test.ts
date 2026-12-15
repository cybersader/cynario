import { Blob as NodeBlob } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { createIncrementalSha256, sha256BlobHex } from './incrementalSha256';

const EXPECTED = 'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592';
const TEXT = 'The quick brown fox jumps over the lazy dog';

function streamableBlob(parts: ConstructorParameters<typeof NodeBlob>[0]): Blob {
  return new NodeBlob(parts) as unknown as Blob;
}

describe('incremental SHA-256', () => {
  it('matches the standard digest across arbitrary chunk boundaries', async () => {
    const hasher = await createIncrementalSha256();
    const bytes = new TextEncoder().encode(TEXT);
    hasher.update(bytes.subarray(0, 3));
    hasher.update(bytes.subarray(3, 19));
    hasher.update(bytes.subarray(19));
    expect(hasher.digestHex()).toBe(EXPECTED);
  });

  it('hashes Blob streams without using whole-value arrayBuffer()', async () => {
    const blob = streamableBlob([TEXT]);
    Object.defineProperty(blob, 'arrayBuffer', {
      value: () => {
        throw new Error('whole-value read was used');
      },
    });
    expect(await sha256BlobHex(blob)).toBe(EXPECTED);
  });

  it('fails closed after finalization and on cancellation', async () => {
    const hasher = await createIncrementalSha256();
    hasher.update(new Uint8Array([1]));
    hasher.digestHex();
    expect(() => hasher.update(new Uint8Array([2]))).toThrow(/finalized/);

    const controller = new AbortController();
    controller.abort();
    await expect(sha256BlobHex(streamableBlob([TEXT]), controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});
