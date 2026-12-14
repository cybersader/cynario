import { describe, expect, it } from 'vitest';
import { canonicalizeSourceUrl } from './canonicalSourceUrl';

describe('canonicalizeSourceUrl', () => {
  it.each([
    ['HTTPS://EXAMPLE.COM:443#section', 'https://example.com/'],
    ['http://Example.com:80/a/../index.json#ignored', 'http://example.com/index.json'],
    ['https://example.com/index.json?b=2&a=1#fragment', 'https://example.com/index.json?b=2&a=1'],
  ])('canonicalizes %s', (input, expected) => {
    expect(canonicalizeSourceUrl(input)).toBe(expected);
  });

  it('preserves query order and non-root trailing slashes', () => {
    expect(canonicalizeSourceUrl('https://example.com/catalog')).not.toBe(
      canonicalizeSourceUrl('https://example.com/catalog/')
    );
    expect(canonicalizeSourceUrl('https://example.com/?a=1&b=2')).not.toBe(
      canonicalizeSourceUrl('https://example.com/?b=2&a=1')
    );
  });

  it.each(['ftp://example.com/index.json', 'javascript:alert(1)', 'not a url', '   ', null])(
    'rejects %j',
    (input) => {
      expect(canonicalizeSourceUrl(input)).toBeNull();
    }
  );
});
