/**
 * Deploy-config seam tests — the container/self-hosted distribution's config surface.
 *
 * Two guarantees carry the whole seam and are asserted hard here:
 *   1. FAIL-SAFE — an absent / 404 / non-JSON / oversized / non-object config
 *      resolves to `null`, and with null the app is byte-identical to today's
 *      public app (getDefaultSources === [Examples]).
 *   2. FAIL-CLOSED — a present-but-malformed config is clamped field-by-field and
 *      never throws; bad sources/fields are dropped; inline bundles flow through
 *      the EXISTING parseSourceFile gate (no new trust path).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  loadDeployConfig,
  validateDeployConfig,
  getDeployConfig,
  initDeployConfig,
  __resetDeployConfigForTest,
  __setDeployConfigForTest,
} from './deployConfig';
import {
  composeDeploySources,
  getDefaultSources,
  getCuratedTags,
  CURATED_TAGS,
  EXAMPLES_SOURCE,
  OFFICIAL_SOURCE,
} from './marketplace';
import {
  createScenarioOrigin,
  findSavedScenarioOrigin,
  getScenarioOrigin,
  saveScenarioOrigin,
} from './scenarioOrigin';
import { validatedResponse } from './http/validatedResponse';
import { resolveSourceName } from './sourceName';

afterEach(() => {
  __resetDeployConfigForTest();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function mockFetch(impl: (url: string) => { ok: boolean; body: string } | 'throw') {
  vi.stubGlobal('fetch', (url: string) => {
    const r = impl(String(url));
    if (r === 'throw') return Promise.reject(new Error('network'));
    return Promise.resolve(new Response(r.body, { status: r.ok ? 200 : 404 }));
  });
}

describe('optional telemetry config', () => {
  it('is absent by default and keeps unrelated config when fields fail closed', async () => {
    expect((await validateDeployConfig({}))?.telemetry).toBeUndefined();
    expect(
      await validateDeployConfig({
        branding: { productName: 'Example' },
        telemetry: { usage: { provider: 'unknown' }, privacyUrl: '//evil.example' },
      })
    ).toEqual({ branding: { productName: 'Example' } });
  });

  it('does not reroute invalid explicit form endpoints to a public fallback', async () => {
    const config = await validateDeployConfig({
      telemetry: {
        feedback: { provider: 'web3forms', endpoint: 'http://internal.example/submit', key: 'key' },
      },
    });
    expect(config?.telemetry?.feedback).toBeUndefined();
  });

  it('validates the four slots and always forces replay opt-in', async () => {
    const cfg = await validateDeployConfig({
      telemetry: {
        privacyUrl: '/privacy',
        issueUrl: null,
        feedbackUrl: 'https://example.com/feedback',
        jamUrl: 'https://example.com/jam',
        usage: { provider: 'posthog', endpoint: 'https://eu.i.posthog.com', key: 'public-key' },
        feedback: { provider: 'web3forms', key: 'form-key', microPrompts: true },
        replay: { provider: 'rrweb-local', optInOnly: false, masking: 'moderate' },
        errors: { provider: 'sentry-envelope', dsn: 'https://public@errors.example.com/42' },
      },
    });
    expect(cfg?.telemetry).toMatchObject({
      mode: 'opt-in',
      privacyUrl: '/privacy',
      issueUrl: null,
      usage: { provider: 'posthog', key: 'public-key' },
      replay: { provider: 'rrweb-local', optInOnly: true, masking: 'moderate' },
      errors: { dsn: 'https://public@errors.example.com/42' },
    });
  });

  it.each([
    'http://example.com',
    'javascript:alert(1)',
    'data:text/plain,x',
    '//example.com',
    '/\\\\evil.example',
    'https://user:pass@example.com',
    'https://example.com/#key',
    'https://example.com/' + 'a'.repeat(2049),
  ])('drops unsafe sink and link URL %s', async (url) => {
    const cfg = await validateDeployConfig({
      telemetry: {
        usage: { provider: 'webhook', endpoint: url },
        privacyUrl: url,
        issueUrl: url,
        feedbackUrl: url,
        jamUrl: url,
      },
    });
    expect(cfg?.telemetry?.usage?.endpoint).toBeUndefined();
    expect(cfg?.telemetry?.privacyUrl).toBeUndefined();
    expect(cfg?.telemetry?.issueUrl).toBeUndefined();
    expect(cfg?.telemetry?.feedbackUrl).toBeUndefined();
    expect(cfg?.telemetry?.jamUrl).toBeUndefined();
  });

  it('caps strings, drops extra fields and fails closed on an invalid mode', async () => {
    const cfg = await validateDeployConfig({
      telemetry: {
        mode: 'enabled',
        usage: { provider: 'umami', key: 'x'.repeat(257), siteId: 'x'.repeat(257) },
        feedback: { provider: 'webhook', microPrompts: 'yes', unexpected: 'secret' },
        replay: { provider: 'posthog', masking: 'none' },
      },
    });
    expect(cfg?.telemetry?.mode).toBe('off');
    expect(cfg?.telemetry?.usage?.key).toBeUndefined();
    expect(cfg?.telemetry?.usage?.siteId).toBeUndefined();
    expect(cfg?.telemetry?.feedback?.microPrompts).toBeUndefined();
    expect(cfg?.telemetry?.replay?.masking).toBe('strict');
    expect(JSON.stringify(cfg)).not.toContain('secret');
  });
});

// ── loadDeployConfig — fail-safe to null ────────────────────────────────────

describe('loadDeployConfig — fail-safe to the public app', () => {
  it('404 (no config mounted) → null', async () => {
    mockFetch(() => ({ ok: false, body: '' }));
    expect(await loadDeployConfig()).toBeNull();
  });

  it('non-JSON body (an SPA-fallback HTML page) → null', async () => {
    mockFetch(() => ({ ok: true, body: '<!doctype html><html>oops</html>' }));
    expect(await loadDeployConfig()).toBeNull();
  });

  it('oversized body → null (readable refusal, never parsed)', async () => {
    mockFetch(() => ({ ok: true, body: 'x'.repeat(2_000_001) }));
    expect(await loadDeployConfig()).toBeNull();
  });

  it.each([false, true])(
    'propagates an unexpected validator rejection (tagged=%s)',
    async (tagged) => {
      const sentinel = 'validator exception fixture';
      const cause = new Error(sentinel);
      const response = new Response(JSON.stringify({ branding: { productName: sentinel } }));
      if (tagged) Object.defineProperty(response, validatedResponse, { value: vi.fn() });
      vi.stubGlobal('fetch', async () => response);
      const trim = String.prototype.trim;
      const spy = vi.spyOn(String.prototype, 'trim').mockImplementation(function (this: string) {
        if (String(this) === sentinel) throw cause;
        return trim.call(this);
      });
      try {
        await expect(loadDeployConfig()).rejects.toBe(cause);
      } finally {
        spy.mockRestore();
      }
    }
  );

  it('network error (fetch throws) → null', async () => {
    mockFetch(() => 'throw');
    expect(await loadDeployConfig()).toBeNull();
  });

  it('a non-object JSON (array / string) → null', async () => {
    mockFetch(() => ({ ok: true, body: '[1,2,3]' }));
    expect(await loadDeployConfig()).toBeNull();
  });

  it('an empty object {} → a valid (empty) config, not null (proves the seam)', async () => {
    mockFetch(() => ({ ok: true, body: '{}' }));
    expect(await loadDeployConfig()).toEqual({});
  });
});

// ── validateDeployConfig — fail-closed clamping ─────────────────────────────

describe('validateDeployConfig — fail-closed clamping', () => {
  it('non-object → null', async () => {
    expect(await validateDeployConfig(null)).toBeNull();
    expect(await validateDeployConfig('nope')).toBeNull();
    expect(await validateDeployConfig(42)).toBeNull();
  });

  it('drops unknown fields, keeps a boolean officialSourceEnabled', async () => {
    const cfg = await validateDeployConfig({
      defaults: { officialSourceEnabled: true, theme: 'dark', bogus: 1 },
      nonsense: 'ignored',
    });
    expect(cfg).toEqual({ defaults: { officialSourceEnabled: true, theme: 'dark' } });
  });

  it('drops a non-boolean officialSourceEnabled and a bad theme', async () => {
    const cfg = await validateDeployConfig({
      defaults: { officialSourceEnabled: 'yes', theme: 'purple' },
    });
    expect(cfg).toEqual({});
  });

  it('keeps a valid https url source, drops a non-http(s) one', async () => {
    const cfg = await validateDeployConfig({
      sources: [
        { type: 'url', url: 'https://intranet/index.json', trust: 'org' },
        { type: 'url', url: 'ftp://bad/index.json' },
        { type: 'url' }, // no url
      ],
    });
    expect(cfg?.sources).toHaveLength(1);
    expect(cfg?.sources?.[0]).toMatchObject({ type: 'url', url: 'https://intranet/index.json' });
  });

  it('defaults legacy URL config to an explicit plaintext Marketplace source kind', async () => {
    const cfg = await validateDeployConfig({
      sources: [{ type: 'url', url: 'https://intranet/index.json' }],
    });
    expect(cfg?.sources?.[0]).toMatchObject({ sourceKind: 'marketplace' });
  });

  it('keeps valid explicit IDs on URL and file sources', async () => {
    const cfg = await validateDeployConfig({
      sources: [
        { type: 'url', id: 'acme-training', url: 'https://intranet/index.json' },
        { type: 'file', id: 'offline_pack.1', bundle: { entries: [{ id: 'a', title: 'A' }] } },
      ],
    });
    expect(cfg?.sources?.map((source) => source.id)).toEqual(['acme-training', 'offline_pack.1']);
  });

  it.each(['UPPER', '   ', 'x'.repeat(129), 'has/slash', 'has:colon', 'bad\u0000id'])(
    'invalid explicit ID %j invalidates its source instead of falling back',
    async (id) => {
      const cfg = await validateDeployConfig({
        sources: [
          { type: 'url', id, url: 'https://invalid.example/index.json' },
          { type: 'url', id: 'valid', url: 'https://valid.example/index.json' },
        ],
      });
      expect(cfg?.sources).toEqual([
        expect.objectContaining({ id: 'valid', url: 'https://valid.example/index.json' }),
      ]);
    }
  );

  it('trims a valid explicit ID and omits every duplicate explicit-ID declaration', async () => {
    const cfg = await validateDeployConfig({
      sources: [
        { type: 'url', id: '  shared  ', url: 'https://one.example/index.json' },
        { type: 'file', id: 'shared', bundle: { entries: [{ id: 'a', title: 'A' }] } },
        { type: 'url', id: 'unique', url: 'https://unique.example/index.json' },
      ],
    });
    expect(cfg?.sources).toEqual([
      expect.objectContaining({ id: 'unique', url: 'https://unique.example/index.json' }),
    ]);
  });

  it('keeps an explicit protected source kind and rejects unknown future kinds', async () => {
    const cfg = await validateDeployConfig({
      sources: [
        {
          type: 'url',
          url: 'https://intranet/protected.json',
          sourceKind: 'protected',
        },
        {
          type: 'url',
          url: 'https://intranet/unknown.json',
          sourceKind: 'encrypted-someday',
        },
        {
          type: 'url',
          url: 'http://intranet/protected.json',
          sourceKind: 'protected',
        },
      ],
    });
    expect(cfg?.sources).toHaveLength(1);
    expect(cfg?.sources?.[0]).toMatchObject({ sourceKind: 'protected' });
  });

  it('keeps a pinned publisher key and explicit integrity policy', async () => {
    const key = 'ab'.repeat(32);
    const cfg = await validateDeployConfig({
      sources: [
        {
          type: 'url',
          url: 'https://intranet/index.json',
          trust: 'org',
          publicKey: key.toUpperCase(),
          integrityPolicy: 'signature-required',
        },
      ],
    });
    expect(cfg?.sources?.[0]).toMatchObject({
      publicKey: key,
      integrityPolicy: 'signature-required',
    });
  });

  it('drops a signature-required source without a valid pinned key', async () => {
    expect(
      await validateDeployConfig({
        sources: [
          {
            type: 'url',
            url: 'https://intranet/index.json',
            publicKey: 'not-a-key',
            integrityPolicy: 'signature-required',
          },
        ],
      })
    ).toEqual({});
  });

  it('drops malformed optional integrity fields without weakening a valid source', async () => {
    const cfg = await validateDeployConfig({
      sources: [
        {
          type: 'url',
          url: 'https://intranet/index.json',
          publicKey: 'short',
          integrityPolicy: 'sometimes',
        },
      ],
    });
    expect(cfg?.sources?.[0]).toEqual({
      type: 'url',
      url: 'https://intranet/index.json',
      sourceKind: 'marketplace',
      name: undefined,
      trust: undefined,
      note: undefined,
      publicKey: undefined,
      integrityPolicy: undefined,
    });
  });

  it('clamps a claimed official trust down to community', async () => {
    const cfg = await validateDeployConfig({
      sources: [{ type: 'url', url: 'https://x/i.json', trust: 'official' }],
    });
    // official is not a DeployTrust → cleanTrust drops it → undefined (composer defaults community)
    expect((cfg?.sources?.[0] as { trust?: string }).trust).toBeUndefined();
  });

  it('resolves an inline file bundle to bundleText', async () => {
    const bundle = { entries: [{ id: 'a', title: 'A' }] };
    const cfg = await validateDeployConfig({ sources: [{ type: 'file', bundle }] });
    const src = cfg?.sources?.[0] as { type: string; bundleText?: string; bundle?: unknown };
    expect(src.type).toBe('file');
    expect(src.bundle).toBeUndefined();
    expect(JSON.parse(src.bundleText!)).toEqual(bundle);
  });

  it('drops a file source with neither bundle nor bundleUrl', async () => {
    const cfg = await validateDeployConfig({ sources: [{ type: 'file' }] });
    expect(cfg).toEqual({});
  });

  it('caps the number of sources at 50', async () => {
    const many = Array.from({ length: 80 }, (_, i) => ({
      type: 'url' as const,
      url: `https://h${i}/i.json`,
    }));
    const cfg = await validateDeployConfig({ sources: many });
    expect(cfg?.sources).toHaveLength(50);
  });
});

// ── validateDeployConfig — branding clamping ────────────────────────────────

describe('validateDeployConfig — branding clamped, never raw HTML/CSS', () => {
  it('keeps a well-formed productName/logoUrl/accent triplet', async () => {
    const cfg = await validateDeployConfig({
      branding: {
        productName: 'Acme SecOps Trainer',
        logoUrl: '/brand/logo.svg',
        accent: '13 150 233',
      },
    });
    expect(cfg?.branding).toEqual({
      productName: 'Acme SecOps Trainer',
      logoUrl: '/brand/logo.svg',
      accent: '13 150 233',
    });
  });

  it('rejects a productName carrying HTML-looking punctuation (fails closed, not stripped)', async () => {
    const cfg = await validateDeployConfig({
      branding: { productName: '<img src=x onerror=alert(1)>' },
    });
    expect(cfg?.branding).toBeUndefined();
  });

  it('drops an over-length productName instead of truncating', async () => {
    const cfg = await validateDeployConfig({ branding: { productName: 'x'.repeat(121) } });
    expect(cfg?.branding).toBeUndefined();
  });

  it('rejects a javascript: logoUrl', async () => {
    const cfg = await validateDeployConfig({
      branding: { logoUrl: 'javascript:alert(1)' },
    });
    expect(cfg?.branding).toBeUndefined();
  });

  it('rejects a protocol-relative // logoUrl (not same-origin)', async () => {
    const cfg = await validateDeployConfig({
      branding: { logoUrl: '//evil.example/logo.svg' },
    });
    expect(cfg?.branding).toBeUndefined();
  });

  it('accepts an absolute https logoUrl', async () => {
    const cfg = await validateDeployConfig({
      branding: { logoUrl: 'https://cdn.acme.example/logo.svg' },
    });
    expect(cfg?.branding?.logoUrl).toBe('https://cdn.acme.example/logo.svg');
  });

  it('rejects an accent that is not a clean "R G B" token (e.g. raw CSS)', async () => {
    const cfg = await validateDeployConfig({
      branding: { accent: 'red; } body { display:none' },
    });
    expect(cfg?.branding).toBeUndefined();
  });

  it('rejects an out-of-range accent channel', async () => {
    const cfg = await validateDeployConfig({ branding: { accent: '999 0 0' } });
    expect(cfg?.branding).toBeUndefined();
  });

  it('an empty/malformed branding object drops the whole key, not a partial', async () => {
    const cfg = await validateDeployConfig({ branding: { productName: 42, logoUrl: null } });
    expect(cfg).toEqual({});
  });
});

// ── validateDeployConfig — collab (self-host tracker/TURN) clamping ────────

describe('validateDeployConfig — collab.trackerUrls (ws/wss scheme allowlist)', () => {
  it('keeps valid ws:// and wss:// urls', async () => {
    const cfg = await validateDeployConfig({
      collab: { trackerUrls: ['ws://localhost:8000', 'wss://tracker.acme.example'] },
    });
    expect(cfg?.collab?.trackerUrls).toEqual(['ws://localhost:8000', 'wss://tracker.acme.example']);
  });

  it('drops non-ws(s) schemes but keeps the valid siblings (per-entry fail-closed)', async () => {
    const cfg = await validateDeployConfig({
      collab: {
        trackerUrls: [
          'ws://localhost:8000',
          'http://localhost:8000',
          'javascript:alert(1)',
          'turn:localhost:3478',
        ],
      },
    });
    expect(cfg?.collab?.trackerUrls).toEqual(['ws://localhost:8000']);
  });

  it('an all-invalid trackerUrls array drops the whole collab key (not an empty array)', async () => {
    const cfg = await validateDeployConfig({ collab: { trackerUrls: ['http://x', 'ftp://y'] } });
    expect(cfg?.collab).toBeUndefined();
  });

  it('caps trackerUrls at 8 entries', async () => {
    const many = Array.from({ length: 20 }, (_, i) => `ws://host${i}:8000`);
    const cfg = await validateDeployConfig({ collab: { trackerUrls: many } });
    expect(cfg?.collab?.trackerUrls).toHaveLength(8);
  });

  it('a non-array trackerUrls is dropped', async () => {
    const cfg = await validateDeployConfig({ collab: { trackerUrls: 'ws://localhost:8000' } });
    expect(cfg?.collab).toBeUndefined();
  });
});

describe('validateDeployConfig — collab.turn (turn/turns scheme allowlist)', () => {
  it('keeps a valid turn config with urls/username/credential', async () => {
    const cfg = await validateDeployConfig({
      collab: { turn: { urls: ['turn:localhost:3478'], username: 'cynario', credential: 'pw' } },
    });
    expect(cfg?.collab?.turn).toEqual({
      urls: ['turn:localhost:3478'],
      username: 'cynario',
      credential: 'pw',
    });
  });

  it('accepts turns: as well as turn:, and a single-string urls value', async () => {
    const cfg = await validateDeployConfig({
      collab: { turn: { urls: 'turns:localhost:5349' } },
    });
    expect(cfg?.collab?.turn).toEqual({ urls: ['turns:localhost:5349'] });
  });

  it('drops non-turn(s) schemes from turn.urls, keeping valid siblings', async () => {
    const cfg = await validateDeployConfig({
      collab: { turn: { urls: ['turn:localhost:3478', 'ws://localhost:8000', 'http://x'] } },
    });
    expect(cfg?.collab?.turn?.urls).toEqual(['turn:localhost:3478']);
  });

  it('a turn object with no valid urls at all is dropped entirely', async () => {
    const cfg = await validateDeployConfig({
      collab: { turn: { urls: ['http://x'], username: 'cynario' } },
    });
    expect(cfg?.collab).toBeUndefined();
  });

  it('an empty collab object ({} with no usable field) is dropped, not kept as {}', async () => {
    const cfg = await validateDeployConfig({ collab: {} });
    expect(cfg?.collab).toBeUndefined();
  });

  it('trackerUrls and turn both present compose into one collab object', async () => {
    const cfg = await validateDeployConfig({
      collab: {
        trackerUrls: ['ws://localhost:8000'],
        turn: { urls: ['turn:localhost:3478'], username: 'cynario', credential: 'pw' },
      },
    });
    expect(cfg?.collab).toEqual({
      trackerUrls: ['ws://localhost:8000'],
      turn: { urls: ['turn:localhost:3478'], username: 'cynario', credential: 'pw' },
    });
  });
});

describe('validateDeployConfig — collab.testOnlyIceTransportPolicy (test-rig-only ICE forcing)', () => {
  it("exact literal 'relay' passes through", async () => {
    const cfg = await validateDeployConfig({
      collab: { turn: { urls: ['turn:localhost:3478'] }, testOnlyIceTransportPolicy: 'relay' },
    });
    expect(cfg?.collab?.testOnlyIceTransportPolicy).toBe('relay');
  });

  it('any other value is dropped (no coercion, no other ICE policy accepted)', async () => {
    for (const bad of ['all', 'RELAY', true, 1, null, {}]) {
      const cfg = await validateDeployConfig({
        collab: { trackerUrls: ['ws://localhost:8000'], testOnlyIceTransportPolicy: bad },
      });
      expect(cfg?.collab?.testOnlyIceTransportPolicy).toBeUndefined();
    }
  });

  it('present alone (no trackerUrls/turn) is still enough to keep the collab key', async () => {
    const cfg = await validateDeployConfig({ collab: { testOnlyIceTransportPolicy: 'relay' } });
    expect(cfg?.collab).toEqual({ testOnlyIceTransportPolicy: 'relay' });
  });
});

// ── composeDeploySources — reuses the BUILD-2 gate ──────────────────────────

describe('composeDeploySources', () => {
  it('null / empty → []', () => {
    expect(composeDeploySources(null)).toEqual([]);
    expect(composeDeploySources({})).toEqual([]);
    expect(composeDeploySources({ sources: [] })).toEqual([]);
  });

  it('explicit ID → a stable pinned, trusted, org-tier subscription', () => {
    const out = composeDeploySources({
      sources: [
        {
          type: 'url',
          id: 'acme-training',
          url: 'https://intranet/index.json',
          name: 'Acme',
          trust: 'org',
        },
      ],
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      id: 'deploy-acme-training',
      name: 'Acme',
      operatorManagedName: 'Acme',
      url: 'https://intranet/index.json',
      sourceKind: 'marketplace',
      trust: 'org',
      trusted: true,
      pinned: true,
    });
  });

  it('preserves legacy id-less coordinates and numeric IDs make them reorder-safe', () => {
    const legacy = composeDeploySources({
      sources: [
        { type: 'url', url: 'https://a.example/index.json' },
        { type: 'url', url: 'https://b.example/index.json' },
      ],
    });
    expect(legacy.map((source) => source.id)).toEqual(['deploy-0', 'deploy-1']);

    const oldOrigin = createScenarioOrigin({
      scenarioId: 'saved-from-a',
      sourceId: 'deploy-0',
      entryId: 'training-1',
      relationship: 'saved-copy',
    });
    saveScenarioOrigin(oldOrigin);

    const migrated = composeDeploySources({
      sources: [
        { type: 'url', id: '0', url: 'https://a.example/index.json' },
        { type: 'url', id: '1', url: 'https://b.example/index.json' },
      ],
    });
    const reordered = composeDeploySources({
      sources: [
        { type: 'url', id: '1', url: 'https://b.example/index.json' },
        { type: 'url', id: '0', url: 'https://a.example/index.json' },
      ],
    });
    expect(migrated.map(({ id, url }) => ({ id, url }))).toEqual([
      { id: 'deploy-0', url: 'https://a.example/index.json' },
      { id: 'deploy-1', url: 'https://b.example/index.json' },
    ]);
    expect(reordered.map(({ id, url }) => ({ id, url }))).toEqual([
      { id: 'deploy-1', url: 'https://b.example/index.json' },
      { id: 'deploy-0', url: 'https://a.example/index.json' },
    ]);
    expect(findSavedScenarioOrigin('deploy-0', 'training-1')).toEqual(oldOrigin);
    expect(getScenarioOrigin('saved-from-a')).toEqual(oldOrigin);
  });

  it('omits runtime-ID and canonical managed-URL conflicts instead of choosing by order', () => {
    expect(
      composeDeploySources({
        sources: [
          { type: 'url', id: '1', url: 'https://explicit.example/index.json' },
          { type: 'url', url: 'https://legacy.example/index.json' },
        ],
      })
    ).toEqual([]);
    expect(
      composeDeploySources({
        sources: [
          { type: 'url', id: 'alpha', url: 'HTTPS://EXAMPLE.COM:443/index.json#one' },
          { type: 'url', id: 'beta', url: 'https://example.com/index.json#two' },
        ],
      })
    ).toEqual([]);
  });

  it('carries deploy-pinned key and integrity policy into the runtime source', () => {
    const out = composeDeploySources({
      sources: [
        {
          type: 'url',
          url: 'https://intranet/index.json',
          sourceKind: 'protected',
          publicKey: 'ab'.repeat(32),
          integrityPolicy: 'signature-required',
        },
      ],
    });
    expect(out[0]).toMatchObject({
      sourceKind: 'protected',
      publicKey: 'ab'.repeat(32),
      integrityPolicy: 'signature-required',
      pinned: true,
      trusted: true,
    });
  });

  it('file source → inline entries via parseSourceFile', () => {
    const bundleText = JSON.stringify({
      source: { name: 'Org Pack', trust: 'org' },
      entries: [{ id: 's1', title: 'Pinned One' }],
    });
    const out = composeDeploySources({ sources: [{ type: 'file', bundleText }] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      name: 'Org Pack',
      publisherSuggestedName: 'Org Pack',
      pinned: true,
      trusted: true,
    });
    expect(out[0].bundledEntries).toHaveLength(1);
    // parseSourceFile stamps source blank; composeDeploySources stamps the id.
    expect(out[0].bundledEntries?.[0].source).toBe(out[0].id);
  });

  it('drops a file source whose bundle text is unparseable (fail-closed)', () => {
    const out = composeDeploySources({ sources: [{ type: 'file', bundleText: 'not json' }] });
    expect(out).toEqual([]);
  });
});

// ── getDefaultSources — additive, byte-identical with no config ──────────────

describe('getDefaultSources with a deploy config', () => {
  it('no config → exactly [Examples] (byte-identical to today)', () => {
    __resetDeployConfigForTest();
    expect(getDefaultSources()).toEqual([EXAMPLES_SOURCE]);
  });

  it('config officialSourceEnabled:true → Examples then Official', () => {
    __setDeployConfigForTest({ defaults: { officialSourceEnabled: true } });
    const d = getDefaultSources();
    expect(d[0]).toBe(EXAMPLES_SOURCE);
    expect(d.at(-1)).toBe(OFFICIAL_SOURCE);
  });

  it('an explicit arg still wins over the config override', () => {
    __setDeployConfigForTest({ defaults: { officialSourceEnabled: true } });
    expect(getDefaultSources(false)).toEqual([EXAMPLES_SOURCE]);
  });

  it('pins org sources right after Examples', () => {
    __setDeployConfigForTest({
      sources: [{ type: 'url', url: 'https://intranet/index.json', name: 'Acme', trust: 'org' }],
    });
    const d = getDefaultSources();
    expect(d[0]).toBe(EXAMPLES_SOURCE);
    expect(d[1]).toMatchObject({
      name: 'Acme',
      operatorManagedName: 'Acme',
      pinned: true,
      trusted: true,
    });
  });

  it('a malformed config that loaded to null degrades to today exactly', async () => {
    mockFetch(() => ({ ok: true, body: 'garbage' }));
    await initDeployConfig();
    expect(getDeployConfig()).toBeNull();
    expect(getDefaultSources()).toEqual([EXAMPLES_SOURCE]);
  });
});

// ── getCuratedTags — the tag-governance deploy toggle ───────────────────────

describe('getCuratedTags — vocabulary.cynarioCuratedTags deploy toggle', () => {
  it('no config → the full curated vocabulary, byte-identical to today', () => {
    __resetDeployConfigForTest();
    expect(getCuratedTags()).toEqual(CURATED_TAGS);
  });

  it('vocabulary.cynarioCuratedTags: false → [] (facets disappear)', () => {
    __setDeployConfigForTest({ vocabulary: { cynarioCuratedTags: false } });
    expect(getCuratedTags()).toEqual([]);
  });

  it('vocabulary.cynarioCuratedTags: true (explicit) → unchanged', () => {
    __setDeployConfigForTest({ vocabulary: { cynarioCuratedTags: true } });
    expect(getCuratedTags()).toEqual(CURATED_TAGS);
  });

  it('a config with no vocabulary key at all → unchanged (additive only)', () => {
    __setDeployConfigForTest({ defaults: { officialSourceEnabled: true } });
    expect(getCuratedTags()).toEqual(CURATED_TAGS);
  });

  it('validateDeployConfig drops a non-boolean cynarioCuratedTags', async () => {
    const cfg = await validateDeployConfig({ vocabulary: { cynarioCuratedTags: 'nope' } });
    expect(cfg).toEqual({});
  });
});

// ── initDeployConfig — idempotent boot ──────────────────────────────────────

describe('initDeployConfig', () => {
  it('is idempotent — a second call returns the same in-flight promise', async () => {
    let calls = 0;
    mockFetch(() => {
      calls++;
      return { ok: true, body: '{}' };
    });
    const a = initDeployConfig();
    const b = initDeployConfig();
    expect(a).toBe(b);
    await a;
    expect(calls).toBe(1);
    expect(getDeployConfig()).toEqual({});
  });
});

// ── the TWO-ORG story, at the config layer ──────────────────────────────────
//
// Federation's config-layer promise: two organizations each mount their OWN
// `config.json` pinning their OWN source(s), and each deploy resolves ONLY
// what it pinned — never the other org's. This is the same seam every other
// describe block above exercises (`validateDeployConfig` → `composeDeploySources`
// → `getDefaultSources`); these tests just point it at two DIFFERENT configs
// (simulating two separate self-hosted deploys, each with the module cache
// seeded to its own config) and assert neither leaks into the other.
describe('two-org story — each org resolves only its own pinned source(s)', () => {
  const orgAConfigRaw = {
    branding: { productName: 'Acme SecOps Trainer' },
    sources: [
      {
        type: 'url',
        url: 'https://intranet.acme.example/marketplace/index.json',
        name: 'Acme Internal',
        trust: 'org',
      },
    ],
  };

  const orgBConfigRaw = {
    branding: { productName: 'Globex Learning' },
    sources: [
      {
        type: 'url',
        url: 'https://intranet.globex.example/index.json',
        name: 'Globex Internal',
        trust: 'org',
      },
      {
        type: 'file',
        name: 'Globex Starter Pack',
        trust: 'org',
        bundle: {
          source: { name: 'Globex Starter Pack', trust: 'org' },
          entries: [{ id: 'globex-onboarding-1', title: 'Globex Onboarding' }],
        },
      },
    ],
  };

  it("Org A resolves ONLY its own pinned URL source — never sees Org B's", async () => {
    const orgAConfig = await validateDeployConfig(orgAConfigRaw);
    __setDeployConfigForTest(orgAConfig);

    const sources = getDefaultSources();
    expect(sources).toHaveLength(2); // Examples + Acme's one pinned source
    expect(sources[0]).toBe(EXAMPLES_SOURCE);
    expect(sources[1]).toMatchObject({
      name: 'Acme Internal',
      operatorManagedName: 'Acme Internal',
      url: 'https://intranet.acme.example/marketplace/index.json',
      trust: 'org',
      trusted: true,
      pinned: true,
    });
    // Org B's hostnames/entries are nowhere in Org A's resolved sources.
    const serialized = JSON.stringify(sources);
    expect(serialized).not.toContain('globex');
    expect(serialized).not.toContain('Globex');
  });

  it("Org B resolves ONLY its own pinned sources (URL + file) — never sees Org A's", async () => {
    const orgBConfig = await validateDeployConfig(orgBConfigRaw);
    __setDeployConfigForTest(orgBConfig);

    const sources = getDefaultSources();
    expect(sources).toHaveLength(3); // Examples + Globex's URL source + Globex's file source
    expect(sources[0]).toBe(EXAMPLES_SOURCE);
    expect(sources[1]).toMatchObject({
      name: 'Globex Internal',
      operatorManagedName: 'Globex Internal',
      url: 'https://intranet.globex.example/index.json',
      trust: 'org',
      pinned: true,
    });
    expect(sources[2]).toMatchObject({
      name: 'Globex Starter Pack',
      publisherSuggestedName: 'Globex Starter Pack',
      operatorManagedName: 'Globex Starter Pack',
      pinned: true,
      trusted: true,
    });
    expect(sources[2].bundledEntries).toHaveLength(1);
    expect(sources[2].bundledEntries?.[0].id).toBe('globex-onboarding-1');

    const serialized = JSON.stringify(sources);
    expect(serialized).not.toContain('acme');
    expect(serialized).not.toContain('Acme');
  });

  it('switching the mounted config (re-deploy) fully replaces the resolved sources — no leakage across the switch', async () => {
    const orgAConfig = await validateDeployConfig(orgAConfigRaw);
    __setDeployConfigForTest(orgAConfig);
    expect(getDefaultSources().map((source) => resolveSourceName(source).displayName)).toEqual([
      'Examples',
      'Acme Internal',
    ]);

    const orgBConfig = await validateDeployConfig(orgBConfigRaw);
    __setDeployConfigForTest(orgBConfig);
    expect(getDefaultSources().map((source) => resolveSourceName(source).displayName)).toEqual([
      'Examples',
      'Globex Internal',
      'Globex Starter Pack',
    ]);
  });

  it("each org's branding is independent too (not just sources)", async () => {
    const orgAConfig = await validateDeployConfig(orgAConfigRaw);
    expect(orgAConfig?.branding?.productName).toBe('Acme SecOps Trainer');

    const orgBConfig = await validateDeployConfig(orgBConfigRaw);
    expect(orgBConfig?.branding?.productName).toBe('Globex Learning');
  });
});
