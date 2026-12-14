import { describe, expect, it } from 'vitest';
import {
  GENERATED_PROTECTED_PASSPHRASE_WORD_COUNT,
  GENERATED_PROTECTED_PASSPHRASE_WORDS,
  generateProtectedPassphrase,
} from './protectedPassphrase';

describe('protected passphrase generation', () => {
  it('preserves the CLI multiword contract for browser publishing', () => {
    const generated = generateProtectedPassphrase(
      (length) => new Uint8Array(Array.from({ length }, (_, index) => index))
    );
    expect(GENERATED_PROTECTED_PASSPHRASE_WORDS).toHaveLength(64);
    expect(generated.split('-')).toHaveLength(GENERATED_PROTECTED_PASSPHRASE_WORD_COUNT);
    expect(generated).toBe(
      'amber-anchor-apple-apron-atlas-bamboo-beacon-birch-bison-breeze-bronze-cactus-canyon-cedar'
    );
  });

  it('refuses a broken randomness provider', () => {
    expect(() => generateProtectedPassphrase(() => new Uint8Array(2))).toThrow(
      /Secure randomness failed/
    );
  });
});
