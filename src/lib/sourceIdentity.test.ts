import { describe, expect, it } from 'vitest';
import {
  PUBLISHER_REVISION_MAX_CHARS,
  PUBLISHER_SOURCE_ID_MAX_CHARS,
  parseOptionalPublisherSourceIdentity,
} from './sourceIdentity';

function parse(
  sourceId: unknown,
  revision: unknown,
  sourceIdPresent = true,
  revisionPresent = true
) {
  return parseOptionalPublisherSourceIdentity(sourceId, revision, sourceIdPresent, revisionPresent);
}

describe('parseOptionalPublisherSourceIdentity', () => {
  it('accepts a permanently legacy declaration with both fields absent', () => {
    expect(parse(undefined, undefined, false, false)).toEqual({ ok: true });
  });

  it('rejects either half of the pair on its own', () => {
    expect(parse('catalog', undefined, true, false)).toEqual({ ok: false, reason: 'incomplete' });
    expect(parse(undefined, 'r1', false, true)).toEqual({ ok: false, reason: 'incomplete' });
  });

  it('preserves a valid opaque pair exactly without trimming or case-folding', () => {
    expect(parse(' Acme/Security ', ' Release:R1 ')).toEqual({
      ok: true,
      identity: { sourceId: ' Acme/Security ', revision: ' Release:R1 ' },
    });
  });

  it('accepts sourceId boundary lengths and rejects 257 characters', () => {
    expect(parse('a', 'r1').ok).toBe(true);
    expect(parse('a'.repeat(PUBLISHER_SOURCE_ID_MAX_CHARS), 'r1').ok).toBe(true);
    expect(parse('a'.repeat(PUBLISHER_SOURCE_ID_MAX_CHARS + 1), 'r1')).toEqual({
      ok: false,
      reason: 'invalid-source-id',
    });
  });

  it.each([
    '',
    '   ',
    `${String.fromCharCode(0)}name`,
    `name${String.fromCharCode(31)}name`,
    `name${String.fromCharCode(127)}name`,
    `name${String.fromCharCode(133)}name`,
    `name${String.fromCodePoint(0x202e)}name`,
    `name${String.fromCodePoint(0x200b)}name`,
    `name${String.fromCodePoint(0x2028)}name`,
  ])('rejects an empty, whitespace-only, control, or format sourceId: %j', (sourceId) => {
    expect(parse(sourceId, 'r1')).toEqual({ ok: false, reason: 'invalid-source-id' });
  });

  it('keeps opaque source labels that resemble image or repository names', () => {
    for (const sourceId of ['.', '..', '/', '\\', 'org/source', 'C:source']) {
      expect(parse(sourceId, 'r1')).toEqual({
        ok: true,
        identity: { sourceId, revision: 'r1' },
      });
    }
  });

  it('accepts revision boundary lengths and rejects 257 characters', () => {
    expect(parse('catalog', 'r').ok).toBe(true);
    expect(parse('catalog', 'r'.repeat(PUBLISHER_REVISION_MAX_CHARS)).ok).toBe(true);
    expect(parse('catalog', 'r'.repeat(PUBLISHER_REVISION_MAX_CHARS + 1))).toEqual({
      ok: false,
      reason: 'invalid-revision',
    });
  });

  it.each([
    '',
    '   ',
    `${String.fromCharCode(0)}r1`,
    `r1${String.fromCharCode(31)}`,
    `r1${String.fromCharCode(127)}`,
    `r1${String.fromCharCode(133)}`,
    `r1${String.fromCodePoint(0x202e)}`,
    `r1${String.fromCodePoint(0x200b)}`,
    `r1${String.fromCodePoint(0x2028)}`,
  ])('rejects an empty, whitespace-only, control, or format revision: %j', (revision) => {
    expect(parse('catalog', revision)).toEqual({ ok: false, reason: 'invalid-revision' });
  });

  it('accepts opaque revision punctuation', () => {
    for (const revision of ['release/1', 'release\\1', '.', 'release:1']) {
      expect(parse('catalog', revision)).toEqual({
        ok: true,
        identity: { sourceId: 'catalog', revision },
      });
    }
  });

  it('rejects present non-string values instead of treating them as absent', () => {
    expect(parse(null, 'r1')).toEqual({ ok: false, reason: 'invalid-source-id' });
    expect(parse('catalog', undefined)).toEqual({ ok: false, reason: 'invalid-revision' });
  });
});
