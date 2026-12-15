/**
 * Pure-layer tests for content-addressed asset refs — no IndexedDB needed.
 * Covers hashing determinism, strict fail-closed ref parsing (the untrusted
 * import surface), and the MIME/size gates.
 */
import { describe, it, expect } from 'vitest';
import {
  hashBlob,
  assetRef,
  parseAssetRef,
  isAssetRef,
  isValidHash,
  checkMimeAllowed,
  checkSizeAllowed,
  DEFAULT_MAX_BYTES,
  DEFAULT_VIDEO_MAX_BYTES,
} from './assetRef';

const HEX64 = 'a'.repeat(64);

describe('hashBlob', () => {
  it('produces a 64-char lowercase-hex SHA-256', async () => {
    const h = await hashBlob(new Blob(['hello'], { type: 'text/plain' }));
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    // Known SHA-256("hello")
    expect(h).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
  });

  it('is deterministic and content-addressed (same bytes → same hash)', async () => {
    const a = await hashBlob(new Blob(['same']));
    const b = await hashBlob(new Blob(['same']));
    const c = await hashBlob(new Blob(['different']));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('does not call whole-value Blob.arrayBuffer()', async () => {
    const blob = new Blob(['streamed']);
    Object.defineProperty(blob, 'arrayBuffer', {
      value: () => {
        throw new Error('whole-value read was used');
      },
    });
    expect(await hashBlob(blob)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('assetRef / isValidHash', () => {
  it('builds a canonical ref from a valid hash', () => {
    expect(assetRef(HEX64)).toBe(`asset:sha256-${HEX64}`);
  });
  it('throws on a malformed hash (programming error, not untrusted input)', () => {
    expect(() => assetRef('nope')).toThrow();
    expect(() => assetRef(HEX64.toUpperCase())).toThrow();
  });
  it('isValidHash rejects non-hex / wrong length / non-string', () => {
    expect(isValidHash(HEX64)).toBe(true);
    expect(isValidHash(HEX64.toUpperCase())).toBe(false);
    expect(isValidHash('a'.repeat(63))).toBe(false);
    expect(isValidHash('a'.repeat(65))).toBe(false);
    expect(isValidHash(123 as unknown)).toBe(false);
  });
});

describe('parseAssetRef (untrusted, fail-closed)', () => {
  it('accepts a canonical ref', () => {
    expect(parseAssetRef(`asset:sha256-${HEX64}`)).toEqual({ hash: HEX64 });
    expect(isAssetRef(`asset:sha256-${HEX64}`)).toBe(true);
  });

  it.each([
    ['uppercase hex', `asset:sha256-${HEX64.toUpperCase()}`],
    ['short hex', 'asset:sha256-abc'],
    ['long hex', `asset:sha256-${'a'.repeat(65)}`],
    ['non-hex chars', 'asset:sha256-XYZ' + 'a'.repeat(61)],
    ['leading whitespace', ` asset:sha256-${HEX64}`],
    ['trailing whitespace', `asset:sha256-${HEX64} `],
    ['wrong algo', `asset:sha1-${HEX64}`],
    ['no prefix', HEX64],
    ['javascript uri', 'javascript:alert(1)'],
    ['https url', 'https://evil.example/x.mp4'],
    ['data uri', 'data:video/mp4;base64,AAAA'],
    ['empty', ''],
    ['null', null],
    ['number', 42],
    ['object', {}],
  ])('rejects %s → null', (_label, input) => {
    expect(parseAssetRef(input as unknown)).toBeNull();
    expect(isAssetRef(input as unknown)).toBe(false);
  });
});

describe('checkMimeAllowed', () => {
  it('allows image/* and video/* by default', () => {
    expect(checkMimeAllowed('video/mp4')).toBeNull();
    expect(checkMimeAllowed('image/png')).toBeNull();
    expect(checkMimeAllowed('VIDEO/MP4')).toBeNull(); // case-insensitive
  });
  it('rejects other types and missing type (fail-closed)', () => {
    expect(checkMimeAllowed('application/pdf')).toMatch(/Unsupported/);
    expect(checkMimeAllowed('text/html')).toMatch(/Unsupported/);
    expect(checkMimeAllowed('')).toMatch(/no media type/);
    expect(checkMimeAllowed(undefined)).toMatch(/no media type/);
  });
  it('honors a widened allowlist param', () => {
    expect(checkMimeAllowed('audio/mpeg', ['audio/'])).toBeNull();
  });
});

describe('checkSizeAllowed', () => {
  it('allows within cap', () => {
    expect(checkSizeAllowed(1024)).toBeNull();
    expect(checkSizeAllowed(DEFAULT_MAX_BYTES)).toBeNull();
  });
  it('rejects oversized and empty', () => {
    expect(checkSizeAllowed(DEFAULT_MAX_BYTES + 1)).toMatch(/too large/);
    expect(checkSizeAllowed(0)).toMatch(/empty/);
    expect(checkSizeAllowed(-5)).toMatch(/empty/);
    expect(checkSizeAllowed(NaN)).toMatch(/empty/);
  });
  it('allows a 286 MB video in either unit without widening the general cap', () => {
    expect(DEFAULT_MAX_BYTES).toBe(200 * 1024 * 1024);
    expect(DEFAULT_VIDEO_MAX_BYTES).toBe(320 * 1024 * 1024);
    for (const size of [286_000_000, 286 * 1024 * 1024, DEFAULT_VIDEO_MAX_BYTES]) {
      expect(checkSizeAllowed(size, DEFAULT_VIDEO_MAX_BYTES)).toBeNull();
      expect(checkSizeAllowed(size)).toMatch(/too large/);
    }
    expect(checkSizeAllowed(DEFAULT_VIDEO_MAX_BYTES + 1, DEFAULT_VIDEO_MAX_BYTES)).toMatch(
      /too large/
    );
  });
  it('honors a custom cap', () => {
    expect(checkSizeAllowed(100, 50)).toMatch(/too large/);
    expect(checkSizeAllowed(40, 50)).toBeNull();
  });
});
