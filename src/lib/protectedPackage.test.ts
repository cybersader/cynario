import { unzipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import {
  ProtectedPackageError,
  createBoundedBlobByteSink,
  createProtectedPackageZipSink,
  validateProtectedPackagePath,
  type ProtectedPackageByteSink,
} from './protectedPackage';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

describe('protected package sinks', () => {
  it('streams a valid ZIP transport for the canonical static tree', async () => {
    const output = createBoundedBlobByteSink(2 * 1024 * 1024);
    const archive = createProtectedPackageZipSink(output);
    await archive.writeFile('objects/opaque/00000000.cynenc', encoder.encode('ciphertext-one'));
    await archive.writeFile('objects/scenario.cynenc', encoder.encode('ciphertext-two'));
    await archive.writeFile('index.json', encoder.encode('{"format":"encrypted-marketplace/1"}'));
    await archive.close();

    const zipBytes = new Uint8Array(await output.getBlob().arrayBuffer());
    const files = unzipSync(zipBytes);
    expect(Object.keys(files).sort()).toEqual([
      'index.json',
      'objects/opaque/00000000.cynenc',
      'objects/scenario.cynenc',
    ]);
    expect(decoder.decode(files['objects/opaque/00000000.cynenc'])).toBe('ciphertext-one');
    expect(decoder.decode(files['index.json'])).toContain('encrypted-marketplace/1');
  });

  it('rejects traversal, absolute, malformed, and duplicate paths', async () => {
    for (const path of ['../index.json', '/index.json', 'objects//x', 'objects\\x', 'objects/']) {
      expect(() => validateProtectedPackagePath(path)).toThrow(ProtectedPackageError);
    }
    const output = createBoundedBlobByteSink(1024 * 1024);
    const archive = createProtectedPackageZipSink(output);
    await archive.writeFile('index.json', encoder.encode('{}'));
    await expect(archive.writeFile('index.json', encoder.encode('{}'))).rejects.toThrow(/unique/);
    await archive.abort(new Error('test cleanup'));
  });

  it('enforces the in-memory fallback budget and erases partial output on abort', async () => {
    const output = createBoundedBlobByteSink(8);
    await output.write(new Uint8Array([1, 2, 3, 4]));
    await expect(output.write(new Uint8Array(5))).rejects.toThrow(/byte budget/);
    expect(output.size).toBe(4);
    await output.abort(new Error('cancelled'));
    expect(output.size).toBe(0);
    expect(() => output.getBlob()).toThrow(/not complete/);
  });

  it('serializes output writes and propagates sink failures', async () => {
    let active = 0;
    let maximumActive = 0;
    let fail = false;
    const abort = vi.fn(async () => undefined);
    const output: ProtectedPackageByteSink = {
      async write(): Promise<void> {
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        await Promise.resolve();
        active -= 1;
        if (fail) throw new Error('disk write failed');
      },
      async close() {},
      abort,
    };
    const archive = createProtectedPackageZipSink(output);
    await archive.writeFile('one.cynenc', new Uint8Array(128));
    fail = true;
    await expect(archive.writeFile('two.cynenc', new Uint8Array(128))).rejects.toThrow(
      /disk write failed/
    );
    await archive.abort(new Error('disk write failed'));
    expect(maximumActive).toBe(1);
    expect(abort).toHaveBeenCalledOnce();
  });
});
