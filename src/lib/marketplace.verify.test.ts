/**
 * Marketplace verification — the RAW-BYTES contract.
 *
 * resolveContent() verifies third-party content against the EXACT bytes of the
 * fetched content file (sha-256 for `entry.hash`, Ed25519 for `entry.sig`),
 * BEFORE parsing. The publisher contract is deliberately dumb — `sha256sum`
 * the file, sign the file — so these tests pin:
 *   - a literal fixture file's bytes verify (hash + source-pinned signature)
 *   - the SAME JSON with reordered keys FAILS (different bytes ⇒ different
 *     hash/signature — that byte-sensitivity IS the contract)
 *   - fail-closed refusals: bad hash, bad sig, wrong key, missing sig
 *   - entry-carried publicKey is display-only and never gates anything
 *
 * OUT of scope (Sprint 6 identity work): the no-hash-no-pinned-key
 * pass-through for third-party content is asserted as-is, not changed.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { getPublicKeyAsync, signAsync, etc as edEtc } from '@noble/ed25519';
import {
  EXAMPLES_SOURCE,
  OFFICIAL_SOURCE,
  getExamplesCatalog,
  getSourceEntriesResult,
  isShippedExample,
  resolveContent,
  resolveContentOrThrow,
  fetchIndex,
} from './marketplace';
import type { MarketplaceEntry, MarketplaceSource } from './marketplace';
import { deriveEntryProvenance, hashLine, signatureLine } from './marketplaceProvenance';
import type { Scenario } from '@/types/scenario';

// ── Fixture: a content file as LITERAL BYTES (wrapper + scenario), the way it
//    would sit on a publisher's static host. Never re-stringified by the tests.
const scenarioObj = {
  id: 'fixture-1',
  version: '2',
  meta: { title: 'Fixture', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
  nodes: [],
  edges: [],
} as unknown as Scenario;

const fileBytes = JSON.stringify({ cynario: 1, scenario: scenarioObj }, null, 2);

// Same parsed value, different bytes: scenario-first key order, minified.
const reorderedBytes = JSON.stringify({ scenario: scenarioObj, cynario: 1 });

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ── Publisher keys + signatures, prepared once ──────────────────────────────
let fileHash: string;
let pubKeyHex: string;
let sigHex: string; // valid signature over fileBytes by pubKey
let otherPubKeyHex: string; // a different publisher's key

beforeAll(async () => {
  fileHash = await sha256(fileBytes);
  const priv = crypto.getRandomValues(new Uint8Array(32));
  pubKeyHex = edEtc.bytesToHex(await getPublicKeyAsync(priv));
  sigHex = edEtc.bytesToHex(await signAsync(new TextEncoder().encode(fileBytes), priv));
  const otherPriv = crypto.getRandomValues(new Uint8Array(32));
  otherPubKeyHex = edEtc.bytesToHex(await getPublicKeyAsync(otherPriv));
});

/** Stub fetch to serve `body` for any URL (the tests own what "the host" returns). */
function serveBytes(body: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body))
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const communitySource = (publicKey?: string): MarketplaceSource => ({
  id: 'third-party',
  name: 'Third Party',
  url: 'https://example.test/index.json',
  trust: 'community',
  publicKey,
});

const entry = (overrides: Partial<MarketplaceEntry> = {}): MarketplaceEntry => ({
  id: 'fixture-1',
  title: 'Fixture',
  tags: [],
  source: 'third-party',
  contentUrl: 'https://example.test/fixture-1.cynario',
  ...overrides,
});

describe('download policy and the two independent detail rows', () => {
  it.each(['community', 'org'] as const)(
    '%s permits a hashless download with no pin; neither check is reported',
    async (trust) => {
      const item = entry(),
        source = { ...communitySource(), trust };
      serveBytes(fileBytes);
      const loaded = await resolveContentOrThrow(item, source);
      expect(loaded?.id).toBe(scenarioObj.id);
      const p = deriveEntryProvenance(item, source, !!loaded);
      expect(hashLine(p)).toBe('No SHA-256 hash was declared, so none was checked.');
      expect(signatureLine(p)).toBe(
        'No signature declared, and no publisher key is pinned for this source.'
      );
    }
  );
  it('reports a verified signature on a hashless file without implying that its bytes went unchecked', async () => {
    const item = entry({ sig: sigHex }),
      source = communitySource(pubKeyHex);
    serveBytes(fileBytes);
    const loaded = await resolveContentOrThrow(item, source);
    expect(loaded?.id).toBe(scenarioObj.id);
    const p = deriveEntryProvenance(item, source, !!loaded);
    expect(hashLine(p)).toBe('No SHA-256 hash was declared, so none was checked.');
    expect(signatureLine(p)).toBe(
      "Signature verified: the file's bytes were signed by the pinned publisher key."
    );
  });
});

describe('resolveContent — raw-bytes integrity (entry.hash)', () => {
  it('accepts when the declared hash matches the fetched bytes', async () => {
    serveBytes(fileBytes);
    const result = await resolveContent(entry({ hash: fileHash }), communitySource());
    expect(result?.id).toBe('fixture-1');
  });

  it('REFUSES the same JSON value with reordered keys — bytes are the contract', async () => {
    serveBytes(reorderedBytes);
    const result = await resolveContent(entry({ hash: fileHash }), communitySource());
    expect(result).toBeNull();
  });

  it('refuses a wrong declared hash (fail closed)', async () => {
    serveBytes(fileBytes);
    const result = await resolveContent(entry({ hash: 'ab'.repeat(32) }), communitySource());
    expect(result).toBeNull();
  });
});

describe('resolveContent — raw-bytes authenticity (source-pinned key)', () => {
  it('accepts a valid Ed25519 signature over the fetched bytes', async () => {
    serveBytes(fileBytes);
    const result = await resolveContent(
      entry({ hash: fileHash, sig: sigHex }),
      communitySource(pubKeyHex)
    );
    expect(result?.id).toBe('fixture-1');
  });

  it('REFUSES a valid signature once the bytes change (reordered keys)', async () => {
    serveBytes(reorderedBytes);
    const result = await resolveContent(entry({ sig: sigHex }), communitySource(pubKeyHex));
    expect(result).toBeNull();
  });

  it('refuses when the source pins a key but the entry has no signature', async () => {
    serveBytes(fileBytes);
    const result = await resolveContent(entry(), communitySource(pubKeyHex));
    expect(result).toBeNull();
  });

  it('refuses a garbage signature (fail closed, never throws)', async () => {
    serveBytes(fileBytes);
    const result = await resolveContent(
      entry({ sig: 'not-hex-at-all' }),
      communitySource(pubKeyHex)
    );
    expect(result).toBeNull();
  });

  it("refuses a signature made by a different publisher's key", async () => {
    serveBytes(fileBytes);
    const result = await resolveContent(entry({ sig: sigHex }), communitySource(otherPubKeyHex));
    expect(result).toBeNull();
  });
});

describe('resolveContent — entry-carried publicKey is display-only', () => {
  it('does NOT gate on an entry-carried key (a tampered index swaps key+sig together)', async () => {
    serveBytes(fileBytes);
    // Bad sig + entry-carried key, no source pin: the entry key must be
    // ignored for verification, so this resolves via the (unchanged, Sprint 6)
    // no-hash-no-pinned-key pass-through.
    const result = await resolveContent(
      entry({ sig: 'ff'.repeat(64), publicKey: pubKeyHex }),
      communitySource()
    );
    expect(result?.id).toBe('fixture-1');
  });

  it('still verifies against the SOURCE key even when the entry carries its own', async () => {
    serveBytes(fileBytes);
    const result = await resolveContent(
      entry({ sig: sigHex, publicKey: otherPubKeyHex }),
      communitySource(pubKeyHex)
    );
    expect(result?.id).toBe('fixture-1');
  });
});

describe('resolveContent — configured integrity policy and URL resolution', () => {
  it('requires a declared matching hash when the source policy says hash-required', async () => {
    serveBytes(fileBytes);
    const source = { ...communitySource(), integrityPolicy: 'hash-required' as const };
    expect(await resolveContent(entry(), source)).toBeNull();
    expect(await resolveContent(entry({ hash: fileHash }), source)).toMatchObject({
      id: 'fixture-1',
    });
  });

  it('signature-required fails closed without a pinned key or declared hash', async () => {
    serveBytes(fileBytes);
    expect(
      await resolveContent(entry({ hash: fileHash, sig: sigHex }), {
        ...communitySource(),
        integrityPolicy: 'signature-required',
      })
    ).toBeNull();
    expect(
      await resolveContent(entry({ sig: sigHex }), {
        ...communitySource(pubKeyHex),
        integrityPolicy: 'signature-required',
      })
    ).toBeNull();
  });

  it('resolves an index-relative content URL against the owning source URL', async () => {
    const fetchSpy = vi.fn(async () => new Response(fileBytes));
    vi.stubGlobal('fetch', fetchSpy);
    const result = await resolveContent(
      entry({ contentUrl: './content/fixture.json' }),
      communitySource()
    );
    expect(result?.id).toBe('fixture-1');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://example.test/content/fixture.json',
      expect.any(Object)
    );
  });

  it('rejects a non-http(s) content URL before any request', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(
      await resolveContent(entry({ contentUrl: 'javascript:alert(1)' }), communitySource())
    ).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('resolveContent — trust-tier and shape edges', () => {
  const officialEntry = (overrides: Partial<MarketplaceEntry> = {}) =>
    entry({ source: OFFICIAL_SOURCE.id, hash: fileHash, ...overrides });

  it('remote official: requires a matching hash even when the parsed value is unchanged', async () => {
    serveBytes(fileBytes);
    const result = await resolveContent(officialEntry(), OFFICIAL_SOURCE);
    expect(result?.id).toBe('fixture-1');
    await expect(
      resolveContentOrThrow(officialEntry({ hash: undefined }), OFFICIAL_SOURCE)
    ).rejects.toThrow(/missing.*SHA-256/);
    serveBytes(reorderedBytes);
    expect(await resolveContent(officialEntry(), OFFICIAL_SOURCE)).toBeNull();
  });

  it('checks the exact response bytes, including a BOM consumed by UTF-8 decoding', async () => {
    const withBom = String.fromCharCode(0xfeff) + fileBytes;
    serveBytes(withBom);
    expect(await resolveContent(officialEntry(), OFFICIAL_SOURCE)).toBeNull();
    const hash = await sha256(withBom);
    expect(await resolveContent(officialEntry({ hash }), OFFICIAL_SOURCE)).toEqual(scenarioObj);
    expect(
      await resolveContent(officialEntry({ hash, sig: sigHex }), {
        ...OFFICIAL_SOURCE,
        publicKey: pubKeyHex,
      })
    ).toBeNull();
  });

  it('remote official: requires a valid content signature when the source pins a key', async () => {
    const pinned = { ...OFFICIAL_SOURCE, publicKey: pubKeyHex };
    serveBytes(fileBytes);
    await expect(resolveContentOrThrow(officialEntry(), pinned)).rejects.toThrow(
      /signature.*missing/
    );
    expect(await resolveContent(officialEntry({ sig: 'ab'.repeat(64) }), pinned)).toBeNull();
    expect(await resolveContent(officialEntry({ sig: sigHex }), pinned)).toEqual(scenarioObj);
  });

  it('only shipped Examples get the trusted offline path, not a copied entry or a claimed source flag', async () => {
    const shipped = getExamplesCatalog().find((e) => e.content)!;
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    expect(await resolveContent(shipped, EXAMPLES_SOURCE)).toEqual(shipped.content);
    expect(await resolveContent({ ...shipped, content: scenarioObj }, EXAMPLES_SOURCE)).toBeNull();
    expect(
      await resolveContent(officialEntry({ content: scenarioObj }), {
        ...OFFICIAL_SOURCE,
        builtin: true,
        bundledEntries: [shipped],
      })
    ).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    serveBytes(
      JSON.stringify({
        source: EXAMPLES_SOURCE,
        entries: [{ ...shipped, contentUrl: './file', builtin: true, shippedExample: true }],
      })
    );
    const remote = await getSourceEntriesResult({ ...OFFICIAL_SOURCE, bundledEntries: [shipped] });
    expect(remote.entries).toHaveLength(1);
    expect(remote.entries[0].source).toBe(OFFICIAL_SOURCE.id);
    expect(remote.entries[0].content).toBeUndefined();
    expect(isShippedExample(remote.entries[0])).toBe(false);
    expect(await resolveContent(remote.entries[0], OFFICIAL_SOURCE)).toBeNull();
  });

  it.each([
    {},
    { cynario: 'unknown/1', entries: [] },
    { entries: [null] },
    { entries: [{ id: 'broken' }] },
  ])('rejects malformed official index rather than opening it: %j', async (index) => {
    serveBytes(JSON.stringify(index));
    expect(await getSourceEntriesResult(OFFICIAL_SOURCE)).toMatchObject({
      ok: false,
      entries: [],
      reason: expect.any(String),
    });
  });

  it('an unwrapped scenario file (no {scenario} wrapper) still resolves — the whole file is what was hashed', async () => {
    const bare = JSON.stringify(scenarioObj);
    serveBytes(bare);
    const result = await resolveContent(entry({ hash: await sha256(bare) }), communitySource());
    expect(result?.id).toBe('fixture-1');
  });

  it('verified bytes that are not JSON fail closed at parse', async () => {
    const junk = 'not json at all';
    serveBytes(junk);
    const result = await resolveContent(entry({ hash: await sha256(junk) }), communitySource());
    expect(result).toBeNull();
  });
});

describe('fetchIndex — publisher-derived Scene Mode metadata', () => {
  it('preserves valid counts while recomputing trusted labels and copy', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              entries: [
                {
                  id: 'mixed',
                  title: 'Mixed',
                  sceneModes: {
                    text: '<script>ignored</script>',
                    modes: [
                      { mode: 'video', count: 1 },
                      { mode: 'decision', count: 2 },
                    ],
                  },
                },
              ],
            })
          )
      )
    );
    const entries = await fetchIndex(communitySource());
    expect(entries[0].sceneModes).toMatchObject({
      kind: 'mixed',
      totalScenes: 3,
      text: 'Decision 2, Video 1',
    });
  });
});

// ── SECURITY: a remote host (index or content file) is a hostile-author-
// controlled sink even for a source the user opted to add — a compromised or
// malicious host must not be able to buy CPU/memory by inflating the response.
describe('resolveContent / fetchIndex — SECURITY: oversized remote response (DoS-by-size)', () => {
  it('resolveContent refuses an oversized content-file response BEFORE hashing or parsing it', async () => {
    const huge = 'x'.repeat(5_000_001);
    serveBytes(huge);
    const parse = vi.spyOn(JSON, 'parse');
    const digestSpy = vi.spyOn(crypto.subtle, 'digest');
    // Deliberately no declared hash needed to prove the point: even with one,
    // the size gate must fire first so the digest is never computed.
    const result = await resolveContent(entry({ hash: 'ab'.repeat(32) }), communitySource());
    expect(result).toBeNull();
    expect(digestSpy).not.toHaveBeenCalled();
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
    digestSpy.mockRestore();
  });

  it('resolveContent accepts a legitimately large-but-under-cap content file', async () => {
    const big = JSON.stringify({ cynario: 1, scenario: { ...scenarioObj, id: 'big-1' } });
    serveBytes(big);
    const result = await resolveContent(
      entry({ id: 'big-1', hash: await sha256(big) }),
      communitySource()
    );
    expect(result?.id).toBe('big-1');
  });

  it('fetchIndex refuses an oversized index response BEFORE calling JSON.parse, returning [] (never throws)', async () => {
    const huge = 'x'.repeat(5_000_001);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(huge))
    );
    const parse = vi.spyOn(JSON, 'parse');
    const source: MarketplaceSource = {
      id: 'huge-source',
      name: 'Huge',
      url: 'https://example.test/index.json',
      trust: 'community',
    };
    const entries = await fetchIndex(source);
    expect(entries).toEqual([]);
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
  });

  it('fetchIndex never throws on a network error (fail closed, returns [])', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      })
    );
    const source: MarketplaceSource = {
      id: 'flaky',
      name: 'Flaky',
      url: 'https://example.test/index.json',
      trust: 'community',
    };
    await expect(fetchIndex(source)).resolves.toEqual([]);
  });
});
