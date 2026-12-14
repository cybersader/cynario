/**
 * SIGN-half ⇄ VERIFY-half round trip.
 *
 * The oracle is the SHIPPED verifier: makePublishArtifact() must produce
 * artifacts that resolveContent() (Sprint 5, commit 117cd29 — sha-256 + Ed25519
 * over the exact fetched bytes, BEFORE parse) accepts. If the sign side and the
 * verify side ever disagree about which bytes are the contract, these fail.
 *
 * We drive resolveContent() through a stubbed fetch that serves the artifact's
 * `content` verbatim — the same way a downloader pulls a publisher's static
 * file — then assert:
 *   - a faithfully served artifact PASSES;
 *   - one flipped content byte FAILS (hash no longer matches);
 *   - a swapped source-pinned publicKey FAILS (signature no longer authenticates);
 *   - reordered JSON keys in the served content FAIL (raw-bytes, not value).
 * Everything is fail-closed: verification failure yields null, never content.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { verifyAsync, etc as edEtc } from '@noble/ed25519';
import {
  generateIdentity,
  loadIdentity,
  getOrCreateIdentity,
  signBytes,
  signBytesWithIdentity,
  validatePublisherIdentity,
} from './identity';
import { makePublishArtifact, resolveContent } from './marketplace';
import type { MarketplaceEntry, MarketplaceSource } from './marketplace';
import type { Scenario } from '@/types/scenario';
import type { Identity } from './identity';

const scenario = {
  id: 'pub-1',
  version: '2',
  meta: { title: 'Publishable', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
  // keys intentionally NOT alphabetical so canonicalization has work to do
  nodes: [],
  edges: [],
  variables: [{ id: 'x', type: 'number', initial: 0 }],
} as unknown as Scenario;

let identity: Identity;
beforeAll(async () => {
  identity = await generateIdentity();
});

/** Serve a fixed body for any URL — the tests own what "the host" returns. */
function serveBytes(body: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body))
  );
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const source = (publicKey?: string): MarketplaceSource => ({
  id: 'third-party',
  name: 'Third Party',
  url: 'https://example.test/index.json',
  trust: 'community',
  publicKey,
});

const entryFor = (a: { hash: string; sig: string }): MarketplaceEntry => ({
  id: 'pub-1',
  title: 'Publishable',
  tags: [],
  source: 'third-party',
  contentUrl: 'https://example.test/pub-1.cynario',
  hash: a.hash,
  sig: a.sig,
});

function storedIdentity(identity: Identity): string {
  return JSON.stringify({
    privateKeyHex: edEtc.bytesToHex(identity.privateKey),
    publicKeyHex: identity.publicKey,
    created: identity.created,
  });
}

describe('makePublishArtifact ⇄ resolveContent (the oracle)', () => {
  it('a faithfully served signed artifact PASSES the shipped verifier', async () => {
    const art = await makePublishArtifact(scenario, identity);
    serveBytes(art.content);
    const result = await resolveContent(entryFor(art), source(art.publicKey));
    expect(result?.id).toBe('pub-1');
  });

  it('one flipped content byte FAILS (integrity)', async () => {
    const art = await makePublishArtifact(scenario, identity);
    // Flip a single character in the served body; hash no longer matches.
    const tampered =
      art.content.slice(0, -2) +
      (art.content.slice(-2, -1) === 'x' ? 'y' : 'x') +
      art.content.slice(-1);
    serveBytes(tampered);
    const result = await resolveContent(entryFor(art), source(art.publicKey));
    expect(result).toBeNull();
  });

  it('a swapped source-pinned publicKey FAILS (authenticity)', async () => {
    const art = await makePublishArtifact(scenario, identity);
    const other = await generateIdentity();
    serveBytes(art.content);
    const result = await resolveContent(entryFor(art), source(other.publicKey));
    expect(result).toBeNull();
  });

  it('reordered JSON keys in the served content FAIL (raw-bytes, not value)', async () => {
    const art = await makePublishArtifact(scenario, identity);
    // Same parsed value, different bytes: re-emit minified with keys as-is.
    const reordered = JSON.stringify(JSON.parse(art.content));
    expect(reordered).not.toBe(art.content);
    serveBytes(reordered);
    const result = await resolveContent(entryFor(art), source(art.publicKey));
    expect(result).toBeNull();
  });
});

describe('signBytes pairs with the raw Ed25519 verifier', () => {
  it('a signature over UTF-8 string bytes verifies with verifyAsync', async () => {
    const msg = 'the exact bytes a downloader fetches';
    const sigHex = await signBytes(msg, identity.privateKey);
    const ok = await verifyAsync(
      edEtc.hexToBytes(sigHex),
      new TextEncoder().encode(msg),
      edEtc.hexToBytes(identity.publicKey)
    );
    expect(ok).toBe(true);
  });

  it('signing a Uint8Array signs those bytes as-is', async () => {
    const bytes = new TextEncoder().encode('raw');
    const sigHex = await signBytes(bytes, identity.privateKey);
    const ok = await verifyAsync(
      edEtc.hexToBytes(sigHex),
      bytes,
      edEtc.hexToBytes(identity.publicKey)
    );
    expect(ok).toBe(true);
  });
});

describe('publisher identity coherence', () => {
  it('accepts a coherent keypair and preserves the low-level signature bytes', async () => {
    const bytes = new TextEncoder().encode('wire-compatible publisher bytes');
    await expect(validatePublisherIdentity(identity, identity.publicKey)).resolves.toBeUndefined();
    await expect(signBytesWithIdentity(bytes, identity)).resolves.toBe(
      await signBytes(bytes, identity.privateKey)
    );
  });

  it('rejects invalid private-key bytes and a mismatched private/public pair', async () => {
    await expect(
      validatePublisherIdentity({ ...identity, privateKey: new Uint8Array(31) })
    ).rejects.toThrow(/exactly 32 bytes/);
    const other = await generateIdentity();
    await expect(
      validatePublisherIdentity({ ...identity, publicKey: other.publicKey })
    ).rejects.toThrow(/do not match/);
  });

  it.each(['', 'ab', 'AB'.repeat(32), `${'ab'.repeat(31)}zz`, ` ${'ab'.repeat(32)}`])(
    'rejects malformed or noncanonical public key encoding: %j',
    async (publicKey) => {
      await expect(validatePublisherIdentity({ ...identity, publicKey })).rejects.toThrow(
        /canonical lowercase/
      );
    }
  );

  it('rejects the wrong independently supplied expected key', async () => {
    const other = await generateIdentity();
    await expect(validatePublisherIdentity(identity, other.publicKey)).rejects.toThrow(
      /independently expected key/
    );
  });
});

describe('identity persistence — on demand only, fail-closed', () => {
  afterEach(() => localStorage.clear());

  it('loadIdentity() returns null when nothing is stored', () => {
    localStorage.clear();
    expect(loadIdentity()).toBeNull();
  });

  it('serializes concurrent first use and returns one committed winner to both callers', async () => {
    localStorage.clear();
    vi.stubGlobal('navigator', {});
    const setItem = vi.spyOn(Storage.prototype, 'setItem');

    const [first, second] = await Promise.all([getOrCreateIdentity(), getOrCreateIdentity()]);

    expect(second).toEqual(first);
    expect(loadIdentity()).toEqual(first);
    expect(setItem.mock.calls.filter(([key]) => key === 'cynario_identity')).toHaveLength(1);
  });

  it('uses a same-origin Web Lock when the browser provides it', async () => {
    localStorage.clear();
    const request = vi.fn(
      async (_name: string, _options: LockOptions, operation: () => Promise<Identity>) =>
        operation()
    );
    vi.stubGlobal('navigator', { locks: { request } });

    const created = await getOrCreateIdentity();

    expect(request).toHaveBeenCalledWith(
      'cynario-publisher-identity-creation',
      { mode: 'exclusive' },
      expect.any(Function)
    );
    expect(loadIdentity()).toEqual(created);
  });

  it('reuses an existing valid identity without writing', async () => {
    const existing = await generateIdentity();
    localStorage.setItem('cynario_identity', storedIdentity(existing));
    const setItem = vi.spyOn(Storage.prototype, 'setItem');

    const loaded = await getOrCreateIdentity();

    expect(loaded).toEqual(existing);
    expect(loadIdentity()).toEqual(existing);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('rejects when the identity write fails and never returns an ephemeral key', async () => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('forced quota failure', 'QuotaExceededError');
    });

    await expect(getOrCreateIdentity()).rejects.toThrow(/could not be persisted safely/);
    expect(loadIdentity()).toBeNull();
  });

  it('rereads after writing and returns a concurrently committed valid winner', async () => {
    localStorage.clear();
    const winner = await generateIdentity();
    const winnerRecord = storedIdentity(winner);
    const originalSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      originalSetItem.call(this, key, value);
      if (key === 'cynario_identity') originalSetItem.call(this, key, winnerRecord);
    });

    const returned = await getOrCreateIdentity();

    expect(returned).toEqual(winner);
    expect(loadIdentity()).toEqual(winner);
  });

  it('a malformed stored record loads as null (fail closed)', () => {
    localStorage.setItem('cynario_identity', '{"privateKeyHex":"nothex","publicKeyHex":"x"}');
    expect(loadIdentity()).toBeNull();
  });

  it('refuses a present malformed record without replacing it', async () => {
    const raw = '{"privateKeyHex":"nothex","publicKeyHex":"x"}';
    localStorage.setItem('cynario_identity', raw);
    await expect(getOrCreateIdentity()).rejects.toThrow(/refusing to replace/);
    expect(localStorage.getItem('cynario_identity')).toBe(raw);
  });

  it('refuses a present incoherent record without rekeying it', async () => {
    const first = await generateIdentity();
    const second = await generateIdentity();
    const raw = JSON.stringify({
      privateKeyHex: edEtc.bytesToHex(first.privateKey),
      publicKeyHex: second.publicKey,
      created: first.created,
    });
    localStorage.setItem('cynario_identity', raw);
    await expect(getOrCreateIdentity()).rejects.toThrow(/do not match/);
    expect(localStorage.getItem('cynario_identity')).toBe(raw);
  });
});
