import { describe, expect, it, vi, afterEach } from 'vitest';
import { uuid } from './uuid';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('uuid', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses crypto.randomUUID when available', () => {
    expect(uuid()).toMatch(V4);
  });

  it('falls back to a valid v4 on insecure origins (no randomUUID/subtle)', () => {
    // Insecure contexts keep getRandomValues but drop randomUUID + subtle.
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    expect(uuid()).toMatch(V4);
  });

  it('survives environments with no crypto at all', () => {
    vi.stubGlobal('crypto', undefined);
    expect(uuid()).toMatch(V4);
  });

  it('generates unique ids in fallback mode', () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const seen = new Set(Array.from({ length: 1000 }, () => uuid()));
    expect(seen.size).toBe(1000);
  });
});
