import { describe, expect, it, vi } from 'vitest';

vi.mock('@noble/ed25519', async () => {
  const actual = await vi.importActual<typeof import('@noble/ed25519')>('@noble/ed25519');
  return {
    ...actual,
    verifyAsync: vi.fn(async () => false),
  };
});

import { generateIdentity, signBytesWithIdentity } from './identity';

describe('publisher signature self-verification', () => {
  it('fails closed when the generated signature does not self-verify', async () => {
    const identity = await generateIdentity();
    await expect(signBytesWithIdentity('publisher bytes', identity)).rejects.toThrow(
      /failed self-verification/
    );
  });
});
