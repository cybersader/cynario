import { describe, expect, it } from 'vitest';
import { normalizeOptionalSourceName, resolveSourceName } from './sourceName';

describe('source display-name normalization', () => {
  it('accepts bounded plain text and trims only the outer whitespace', () => {
    expect(normalizeOptionalSourceName('  Blue Team Library  ')).toBe('Blue Team Library');
  });

  const hostileOptionalNames: Array<[string, unknown]> = [
    ['null', null],
    ['non-string', 42],
    ['empty', ''],
    ['whitespace-only', '   '],
    ['overlong', 'x'.repeat(201)],
    ['markup delimiters', '<img src=x onerror=alert(1)>'],
    ['line feed', 'line\nbreak'],
    ['line separator U+2028', `Trusted${String.fromCodePoint(0x2028)}evil`],
    ['paragraph separator U+2029', `Trusted${String.fromCodePoint(0x2029)}evil`],
    ['Arabic letter mark U+061C', `Trusted${String.fromCodePoint(0x061c)}evil`],
    ['right-to-left override U+202E', `bidi${String.fromCodePoint(0x202e)}spoof`],
    ['zero-width space U+200B', `zero${String.fromCodePoint(0x200b)}width`],
    ['soft hyphen U+00AD', `soft${String.fromCodePoint(0x00ad)}hyphen`],
    ['zero-width joiner U+200D', `zero${String.fromCodePoint(0x200d)}joiner`],
    ['word joiner U+2060', `word${String.fromCodePoint(0x2060)}joiner`],
    ['variation selector U+FE0F', `variation${String.fromCodePoint(0xfe0f)}selector`],
    ...Array.from({ length: 6 }, (_, offset) => {
      const codePoint = 0x206a + offset;
      return [
        `deprecated bidi formatting U+${codePoint.toString(16).toUpperCase()}`,
        `Trusted${String.fromCodePoint(codePoint)}evil`,
      ] as [string, unknown];
    }),
  ];

  it.each(hostileOptionalNames)(
    'drops a hostile optional name without rewriting it: %s',
    (_label, value) => {
      expect(normalizeOptionalSourceName(value)).toBeUndefined();
    }
  );
});

describe('source display-name authority', () => {
  it('uses operator name, publisher suggestion, then legacy for managed sources', () => {
    expect(
      resolveSourceName({
        name: 'Legacy',
        pinned: true,
        operatorManagedName: 'Organization Library',
        publisherSuggestedName: 'Publisher Library',
        localAlias: 'Ignored alias',
      })
    ).toEqual({ displayName: 'Organization Library', authority: 'operator-managed' });

    expect(
      resolveSourceName({
        name: 'Legacy',
        pinned: true,
        publisherSuggestedName: 'Publisher Library',
        localAlias: 'Ignored alias',
      })
    ).toEqual({ displayName: 'Publisher Library', authority: 'publisher-suggested' });

    expect(
      resolveSourceName({ name: 'Legacy', pinned: true, localAlias: 'Ignored alias' })
    ).toEqual({
      displayName: 'Legacy',
      authority: 'legacy',
    });
  });

  it('uses local alias, publisher suggestion, then legacy for personal and file sources', () => {
    expect(
      resolveSourceName({
        name: 'Legacy',
        localAlias: 'My Library',
        publisherSuggestedName: 'Publisher Library',
        operatorManagedName: 'Ignored operator field',
      })
    ).toEqual({ displayName: 'My Library', authority: 'local-alias' });

    expect(
      resolveSourceName({ name: 'Legacy', publisherSuggestedName: 'Publisher Library' })
    ).toEqual({ displayName: 'Publisher Library', authority: 'publisher-suggested' });

    expect(resolveSourceName({ name: 'Legacy' })).toEqual({
      displayName: 'Legacy',
      authority: 'legacy',
    });
  });
});
