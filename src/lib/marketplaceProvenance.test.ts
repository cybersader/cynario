/**
 * Pure-function coverage for the honest provenance/integrity derivation
 * (dd-2026-07-09-marketplace-federation-ia.md §4.4: never render a check that
 * didn't actually run). Every basis × declared/checked combination reachable
 * from real data is exercised; the one "not reachable in practice" combo
 * (signature declared=false, keyPinned=true) is asserted anyway since the
 * function must stay honest even off the beaten path.
 */
import { describe, it, expect } from 'vitest';
import {
  deriveEntryProvenance,
  hashLine,
  signatureLine,
  basisLine,
  deriveSourceProvenance,
  sourceIntegrityLine,
  type EntryProvenance,
} from './marketplaceProvenance';
import {
  getExamplesCatalog,
  OFFICIAL_SOURCE,
  type MarketplaceEntry,
  type MarketplaceSource,
} from './marketplace';

function entry(overrides: Partial<MarketplaceEntry> = {}): MarketplaceEntry {
  return {
    id: 'e1',
    title: 'Test entry',
    tags: [],
    source: 'src',
    ...overrides,
  };
}

function source(overrides: Partial<MarketplaceSource> = {}): MarketplaceSource {
  return {
    id: 'src',
    name: 'A source',
    trust: 'community',
    ...overrides,
  };
}

describe('deriveEntryProvenance — basis selection', () => {
  it('unresolved when resolution failed, regardless of trust/content', () => {
    const p = deriveEntryProvenance(entry({ content: {} as never }), source(), false);
    expect(p.basis).toBe('unresolved');
  });

  it('only a shipped Example gets the bundled provenance', () => {
    const p = deriveEntryProvenance(getExamplesCatalog()[0], source({ trust: 'official' }), true);
    expect(p.basis).toBe('official');
    expect(p.official).toBe(true);
  });

  it('can identify a shipped example before inspection without verifying a file', () => {
    const bundled = getExamplesCatalog()[0];
    const src = source({ trust: 'official' });
    const result = deriveEntryProvenance(bundled, src, false);
    expect(result.basis).toBe('official');
    expect(result.hash.checked).toBe(false);
    expect(result.signature.checked).toBe(false);
    expect(deriveEntryProvenance({ ...bundled }, src, false).basis).toBe('unresolved');
  });

  it('inline when entry carries content and the source is non-official', () => {
    const p = deriveEntryProvenance(entry({ content: {} as never }), source(), true);
    expect(p.basis).toBe('inline');
  });

  it('network when the entry has no inline content and the source is non-official', () => {
    const p = deriveEntryProvenance(entry({ contentUrl: 'https://x/y.json' }), source(), true);
    expect(p.basis).toBe('network');
  });

  it('defaults trust to community when the source is missing (defensive)', () => {
    const p = deriveEntryProvenance(entry({ contentUrl: 'https://x' }), undefined, true);
    expect(p.trust).toBe('community');
    expect(p.basis).toBe('network');
  });
});

describe('deriveEntryProvenance — hash/signature checked ONLY on the network basis', () => {
  it('official never marks hash/sig checked even if declared', () => {
    const p = deriveEntryProvenance(
      entry({ content: {} as never, hash: 'a'.repeat(64), sig: 'ab' }),
      source({ trust: 'official', publicKey: 'pub' }),
      true
    );
    expect(p.hash.checked).toBe(false);
    expect(p.signature.checked).toBe(false);
  });

  it('inline never marks hash/sig checked even if declared + key pinned', () => {
    const p = deriveEntryProvenance(
      entry({ content: {} as never, hash: 'a'.repeat(64), sig: 'ab' }),
      source({ publicKey: 'pub' }),
      true
    );
    expect(p.basis).toBe('inline');
    expect(p.hash.declared).toBe(true);
    expect(p.hash.checked).toBe(false);
    expect(p.signature.declared).toBe(true);
    expect(p.signature.checked).toBe(false);
  });

  it('network + declared hash + resolved ⇒ hash checked (fail-closed guarantee)', () => {
    const p = deriveEntryProvenance(
      entry({ contentUrl: 'https://x', hash: 'a'.repeat(64) }),
      source(),
      true
    );
    expect(p.hash.declared).toBe(true);
    expect(p.hash.checked).toBe(true);
  });

  it('network + no declared hash ⇒ not checked (nothing to check)', () => {
    const p = deriveEntryProvenance(entry({ contentUrl: 'https://x' }), source(), true);
    expect(p.hash.declared).toBe(false);
    expect(p.hash.checked).toBe(false);
  });

  it('network + sig + pinned key + resolved ⇒ signature checked', () => {
    const p = deriveEntryProvenance(
      entry({ contentUrl: 'https://x', sig: 'ab' }),
      source({ publicKey: 'pub' }),
      true
    );
    expect(p.signature.declared).toBe(true);
    expect(p.signature.keyPinned).toBe(true);
    expect(p.signature.checked).toBe(true);
  });

  it('network + sig but NO pinned key ⇒ declared but not checked', () => {
    const p = deriveEntryProvenance(entry({ contentUrl: 'https://x', sig: 'ab' }), source(), true);
    expect(p.signature.declared).toBe(true);
    expect(p.signature.keyPinned).toBe(false);
    expect(p.signature.checked).toBe(false);
  });

  it('network + no sig + pinned key ⇒ never reachable via resolveContent, but stays honest', () => {
    const p = deriveEntryProvenance(
      entry({ contentUrl: 'https://x' }),
      source({ publicKey: 'pub' }),
      true
    );
    expect(p.signature.declared).toBe(false);
    expect(p.signature.keyPinned).toBe(true);
    expect(p.signature.checked).toBe(false);
  });
});

describe('copy lines never assert a check that did not run', () => {
  const cases: { name: string; p: EntryProvenance }[] = [
    {
      name: 'official, unsigned',
      p: deriveEntryProvenance(
        entry({ content: {} as never }),
        source({ trust: 'official' }),
        true
      ),
    },
    {
      name: 'official, declares hash+sig anyway',
      p: deriveEntryProvenance(
        entry({ content: {} as never, hash: 'a'.repeat(64), sig: 'ab' }),
        source({ trust: 'official', publicKey: 'pub' }),
        true
      ),
    },
    {
      name: 'inline, no declarations',
      p: deriveEntryProvenance(entry({ content: {} as never }), source(), true),
    },
    {
      name: 'inline, declares hash+sig',
      p: deriveEntryProvenance(
        entry({ content: {} as never, hash: 'a'.repeat(64), sig: 'ab' }),
        source({ publicKey: 'pub' }),
        true
      ),
    },
    {
      name: 'network, verified hash + sig',
      p: deriveEntryProvenance(
        entry({ contentUrl: 'https://x', hash: 'a'.repeat(64), sig: 'ab' }),
        source({ publicKey: 'pub' }),
        true
      ),
    },
    {
      name: 'network, nothing declared',
      p: deriveEntryProvenance(entry({ contentUrl: 'https://x' }), source(), true),
    },
    {
      name: 'unresolved',
      p: deriveEntryProvenance(entry({ contentUrl: 'https://x' }), source(), false),
    },
  ];

  for (const { name, p } of cases) {
    it(`${name}: hash line never says "verified" unless hash.checked`, () => {
      const line = hashLine(p);
      if (!p.hash.checked) expect(line.toLowerCase()).not.toContain('verified');
    });
    it(`${name}: signature line never says "verified" unless signature.checked`, () => {
      const line = signatureLine(p);
      if (!p.signature.checked) expect(line.toLowerCase()).not.toContain('verified');
    });
    it(`${name}: basisLine + hashLine + signatureLine are all non-empty strings`, () => {
      expect(basisLine(p).length).toBeGreaterThan(0);
      expect(hashLine(p).length).toBeGreaterThan(0);
      expect(signatureLine(p).length).toBeGreaterThan(0);
    });
  }

  it('the one genuinely-verified case DOES say verified (real, not theater)', () => {
    const p = deriveEntryProvenance(
      entry({ contentUrl: 'https://x', hash: 'a'.repeat(64), sig: 'ab' }),
      source({ publicKey: 'pub' }),
      true
    );
    expect(hashLine(p).toLowerCase()).toContain('verified');
    expect(signatureLine(p).toLowerCase()).toContain('verified');
    expect(signatureLine(p)).toMatch(/file.{0,16}bytes.*signed by the pinned publisher key/i);
  });
});

describe('deriveSourceProvenance + sourceIntegrityLine', () => {
  it('builtin source: trusted-by-default line, never a check claim', () => {
    const p = deriveSourceProvenance(source({ builtin: true, trust: 'official' }));
    expect(p.builtin).toBe(true);
    expect(sourceIntegrityLine(p)).toMatch(/trusted by default/i);
  });

  it('remote official: curation is not authenticated publisher identity', () => {
    const remote = entry({
      hash: 'a'.repeat(64),
      sig: 'ab',
      contentUrl: 'https://example.test/file',
    });
    const before = deriveEntryProvenance(remote, OFFICIAL_SOURCE, false);
    expect(before.hash.checked).toBe(false);
    const after = deriveEntryProvenance(remote, OFFICIAL_SOURCE, true);
    expect(after.basis).toBe('network');
    expect(after.hash.checked).toBe(true);
    expect(signatureLine(after)).toMatch(/no publisher key is pinned/);
    expect(sourceIntegrityLine(deriveSourceProvenance(OFFICIAL_SOURCE))).toMatch(
      /publisher is not authenticated/
    );
    const p = deriveSourceProvenance(source({ trust: 'official', url: 'https://official' }));
    const line = sourceIntegrityLine(p);
    expect(line).toContain(
      "Official catalog, no publisher key pinned. This listing hasn't been independently verified."
    );
    expect(line.replace("hasn't been independently verified", '')).not.toMatch(
      /curated|reviewed|trusted by review|verified|ships with Cynario/i
    );
  });

  it.each(['org', 'community'] as const)(
    'uses conditional hash copy for %s with or without a pinned key',
    (trust) => {
      for (const publicKey of [undefined, 'pub']) {
        const p = deriveSourceProvenance(source({ trust, url: 'https://example.test', publicKey }));
        expect(sourceIntegrityLine(p)).toContain(
          'If a listing declares a SHA-256 hash, the download must match it.'
        );
        expect(sourceIntegrityLine(p)).toContain(
          publicKey ? 'valid signature from the pinned publisher key' : 'no publisher key is pinned'
        );
      }
    }
  );
  it.each(['hash-required', 'signature-required'] as const)(
    'distinguishes %s from optional hashes',
    (integrityPolicy) => {
      const p = deriveSourceProvenance(
        source({ url: 'https://example.test', integrityPolicy, publicKey: 'pub' })
      );
      expect(sourceIntegrityLine(p)).toContain(
        'A SHA-256 hash is required, and the download must match it.'
      );
      expect(sourceIntegrityLine(p)).toContain('valid signature from the pinned publisher key');
    }
  );
  it('does not describe unsigned downloads as available if signature-required lacks its key', () => {
    const p = deriveSourceProvenance(
      source({ url: 'https://example.test', integrityPolicy: 'signature-required' })
    );
    expect(sourceIntegrityLine(p)).toContain(
      'Downloads are refused until a publisher key is pinned.'
    );
  });
  it('file/inline source: unverified-inline line', () => {
    const p = deriveSourceProvenance(source({ bundledEntries: [] }));
    expect(p.inline).toBe(true);
    expect(sourceIntegrityLine(p)).toMatch(/isn.t independently checked/i);
  });

  it('networked source with no pinned key: hash-checked, sig not checked', () => {
    const p = deriveSourceProvenance(source({ url: 'https://x' }));
    expect(p.networked).toBe(true);
    expect(p.keyPinned).toBe(false);
    expect(sourceIntegrityLine(p)).toMatch(/no publisher key is pinned/i);
  });

  it('networked source with a pinned key: signature required', () => {
    const p = deriveSourceProvenance(source({ url: 'https://x', publicKey: 'pub' }));
    expect(sourceIntegrityLine(p)).toMatch(/valid signature/i);
  });
});
