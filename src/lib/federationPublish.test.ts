/**
 * federation:publish — round-trip tests.
 *
 * The whole point of this module is that its OUTPUT is loadable by the REAL,
 * unmodified client code — never a format only this module understands. So
 * these tests build a source with `publishSource()`, serve it through a
 * mocked `fetch` keyed by URL (simulating a static host), and then load it
 * back with the actual `fetchIndex()` / `resolveContent()` from marketplace.ts
 * — the exact functions a live client calls. No re-implementation of the
 * verify logic anywhere in this file.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  publishSource,
  parseScenarioFileText,
  FEDERATION_MAX_ENTRIES,
  FEDERATION_MAX_ENTRY_CHARS,
  type PublishResult,
} from './federationPublish';
import { fetchIndex, resolveContent } from './marketplace';
import type { MarketplaceSource } from './marketplace';
import { generateIdentity, verifyBytes } from './identity';
import { canonicalSourceLifecycleStatementBytes } from './sourceLifecycle';
import type { Scenario } from '@/types/scenario';
import { assetRef, hashBlob } from './assets/assetRef';

const BASE_URL = 'https://acme.example/cynario-source';

function pngBlob(payload = 'cover'): Blob {
  return new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), payload], {
    type: 'image/png',
  });
}

function scenario(overrides: Partial<Scenario> = {}): Scenario {
  return {
    id: overrides.id ?? 'scn-1',
    version: '2.0',
    startNodeId: 'n1',
    meta: {
      title: 'Fixture Scenario',
      description: 'A test fixture.',
      created: '2026-01-01T00:00:00Z',
      modified: '2026-01-01T00:00:00Z',
      tags: ['fixture'],
    },
    nodes: [
      {
        id: 'n1',
        type: 'node',
        position: { x: 0, y: 0 },
        data: { title: 'Start', content: 'Hello.', outputs: [] },
      },
    ],
    edges: [],
    ...overrides,
  } as unknown as Scenario;
}

/** Serve a `PublishResult`'s files as a static host would, keyed by absolute URL. */
function serveResult(result: PublishResult) {
  const byUrl = new Map<string, string | Uint8Array>();
  for (const f of result.files) {
    byUrl.set(`${BASE_URL}/${f.path}`, f.content);
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const body = byUrl.get(String(url));
      if (body === undefined) return new Response('', { status: 404 });
      return new Response(typeof body === 'string' ? body : body.slice().buffer);
    })
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const urlSource = (publicKey?: string): MarketplaceSource => ({
  id: 'acme',
  name: 'Acme',
  url: `${BASE_URL}/index.json`,
  trust: 'org',
  publicKey,
});

describe('publishSource — output shape', () => {
  it('emits canonical Scenario 3 bytes when protected mode is absent', async () => {
    const fixture = scenario({
      id: 'byte-compatible',
      meta: {
        title: 'Plain Fixture',
        description: 'Stable bytes.',
        created: '2026-01-01T00:00:00Z',
        modified: '2026-01-01T00:00:00Z',
        tags: ['plain'],
      },
    });
    const result = await publishSource([fixture], { name: 'Acme', trust: 'org' }, BASE_URL);
    const expectedIndex = JSON.stringify(
      {
        cynario: 'marketplace-index/1',
        source: { name: 'Acme', trust: 'org' },
        entries: [
          {
            id: 'byte-compatible',
            title: 'Plain Fixture',
            description: 'Stable bytes.',
            tags: ['plain'],
            source: '',
            contentUrl: `${BASE_URL}/content/byte-compatible.json`,
            hash: '6c0a98224971aa132ace9b2b99298d319804881fabe5d22fc961cf05273a9c42',
            estimatedMinutes: 1,
            sceneModes: {
              kind: 'single',
              totalScenes: 1,
              modes: [{ mode: 'decision', label: 'Decision', count: 1 }],
              text: 'Decision',
            },
            thumbnail: { kind: 'auto' },
          },
        ],
      },
      null,
      2
    );
    const expectedContent = JSON.stringify(
      {
        cynario: 1,
        scenario: {
          edges: [],
          id: 'byte-compatible',
          meta: {
            created: '2026-01-01T00:00:00Z',
            description: 'Stable bytes.',
            modified: '2026-01-01T00:00:00Z',
            tags: ['plain'],
            title: 'Plain Fixture',
          },
          nodes: [
            {
              data: { content: 'Hello.', outputs: [], title: 'Start' },
              id: 'n1',
              position: { x: 0, y: 0 },
              type: 'node',
            },
          ],
          startNodeId: 'n1',
          version: '3.0',
        },
      },
      null,
      2
    );
    expect(result.files).toEqual([
      { path: 'index.json', content: expectedIndex },
      { path: 'content/byte-compatible.json', content: expectedContent },
    ]);
  });

  it('keeps facilitation bodies in complete content while omitting them from listing metadata', async () => {
    const fixture = scenario({
      id: 'facilitation-portability',
      nodes: [
        {
          id: 'n1',
          type: 'node',
          position: { x: 0, y: 0 },
          data: {
            title: 'Start',
            content: 'Participant-visible content.',
            outputs: [],
            perspectiveContext: 'FEDERATION-PERSPECTIVE-MARKER',
            presenterNotes: 'FEDERATION-PRESENTER-NOTES-MARKER',
            aiGuidance: 'FEDERATION-AI-GUIDANCE-MARKER',
          },
        },
      ],
      facilitation: {
        v: 1,
        runtimeSharingDefault: 'full',
        supportDocuments: [
          {
            id: '99999999-9999-4999-8999-999999999999',
            title: 'FEDERATION-SUPPORT-TITLE-MARKER',
            content: 'FEDERATION-SUPPORT-CONTENT-MARKER',
          },
        ],
      },
    });

    const result = await publishSource([fixture], { name: 'Acme', trust: 'org' }, BASE_URL);
    const indexText = String(
      result.files.find((file) => file.path === 'index.json')?.content ?? ''
    );
    const contentText = String(
      result.files.find((file) => file.path === 'content/facilitation-portability.json')?.content ??
        ''
    );

    for (const marker of [
      'FEDERATION-PERSPECTIVE-MARKER',
      'FEDERATION-PRESENTER-NOTES-MARKER',
      'FEDERATION-AI-GUIDANCE-MARKER',
      'FEDERATION-SUPPORT-TITLE-MARKER',
      'FEDERATION-SUPPORT-CONTENT-MARKER',
    ]) {
      expect(indexText).not.toContain(marker);
      expect(contentText).toContain(marker);
    }
  });

  it('migrates legacy Image and Video geometry before federation hashing and serialization', async () => {
    const fixture = scenario({
      id: 'legacy-spatial',
      version: '2.1',
      nodes: [
        {
          id: 'n1',
          type: 'node',
          position: { x: 0, y: 0 },
          data: {
            title: 'Spatial start',
            content: '',
            outputs: [
              {
                id: 'image-region',
                type: 'button',
                label: 'Cabinet',
                presentations: {
                  image: {
                    v: 1,
                    geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
                  },
                },
              },
              {
                id: 'video-region',
                type: 'area',
                label: 'Console',
                metadata: {
                  source: 'legacy',
                  region: {
                    x: 10,
                    y: 20,
                    w: 30,
                    h: 25,
                    start: 4,
                    end: 12,
                    shape: 'polygon',
                    points: [
                      [10, 20],
                      [40, 20],
                      [40, 45],
                      [10, 45],
                    ],
                  },
                },
              },
            ],
          },
        },
      ],
    } as unknown as Partial<Scenario>);
    const result = await publishSource([fixture], { name: 'Acme' }, BASE_URL);
    const contentFile = result.files.find((file) => file.path.endsWith('legacy-spatial.json'))!;
    const wrapped = JSON.parse(String(contentFile.content));
    const emitted = wrapped.scenario as Scenario;

    expect(emitted.version).toBe('3.0');
    expect(emitted.nodes[0].data.outputs?.[0].presentations?.image).toEqual({
      v: 2,
      geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
    });
    expect(emitted.nodes[0].data.outputs?.[1]).toMatchObject({
      metadata: { source: 'legacy' },
      presentations: {
        video: {
          v: 1,
          geometry: {
            kind: 'polygon',
            points: [
              { x: 0.1, y: 0.2 },
              { x: 0.4, y: 0.2 },
              { x: 0.4, y: 0.45 },
              { x: 0.1, y: 0.45 },
            ],
          },
          start: 4,
          end: 12,
        },
      },
    });
    expect(emitted.nodes[0].data.outputs?.[1].metadata).not.toHaveProperty('region');
  });

  it('skips future-major and malformed-current geometry instead of publishing mixed bytes', async () => {
    const future = scenario({ id: 'future', version: '4.0' });
    const malformed = scenario({
      id: 'malformed',
      version: '3.0',
      nodes: [
        {
          id: 'n1',
          type: 'node',
          position: { x: 0, y: 0 },
          data: {
            title: 'Malformed',
            content: '',
            outputs: [
              {
                id: 'bad-polygon',
                type: 'button',
                label: 'Bad',
                presentations: {
                  image: {
                    v: 2,
                    geometry: {
                      kind: 'polygon',
                      points: [
                        { x: 0.1, y: 0.1 },
                        { x: 0.8, y: 0.8 },
                      ],
                    },
                  },
                },
              },
            ],
          },
        },
      ],
    } as unknown as Partial<Scenario>);
    const result = await publishSource([future, malformed], { name: 'Acme' }, BASE_URL);
    expect(result.index.entries).toHaveLength(0);
    expect(result.skipped).toHaveLength(2);
    expect(result.skipped.map((item) => item.id)).toEqual(['future', 'malformed']);
  });

  it('emits a valid publisher identity pair only under index.source', async () => {
    const result = await publishSource(
      [scenario()],
      { name: 'Acme', sourceId: 'acme/security-training', revision: 'Release:R7' },
      BASE_URL
    );

    expect(result.index.source).toMatchObject({
      sourceId: 'acme/security-training',
      revision: 'Release:R7',
    });
    expect(result.index).not.toHaveProperty('sourceId');
    expect(result.index).not.toHaveProperty('revision');
    expect(result.index.entries[0]).not.toHaveProperty('sourceId');
    expect(result.index.entries[0]).not.toHaveProperty('revision');
  });

  it('rejects incomplete or invalid identity before producing publisher files', async () => {
    await expect(
      publishSource([], { name: 'Acme', sourceId: 'catalog' }, BASE_URL)
    ).rejects.toThrow(/supplied together/);
    await expect(
      publishSource([], { name: 'Acme', sourceId: 'catalog', revision: ' '.repeat(3) }, BASE_URL)
    ).rejects.toThrow(/revision/);
    await expect(
      publishSource([], { name: 'Acme', sourceId: 'x'.repeat(257), revision: 'r1' }, BASE_URL)
    ).rejects.toThrow(/sourceId/);
  });

  it('rejects an incoherent signing identity before producing plaintext publisher files', async () => {
    const first = await generateIdentity();
    const second = await generateIdentity();
    const resolveAsset = vi.fn(async () => null);
    await expect(
      publishSource([scenario()], { name: 'Acme' }, BASE_URL, {
        identity: { ...first, publicKey: second.publicKey },
        resolveAsset,
      })
    ).rejects.toThrow(/do not match/);
    expect(resolveAsset).not.toHaveBeenCalled();
  });

  it('allows mirrors at different URLs to publish the same opaque pair', async () => {
    const meta = { name: 'Acme', sourceId: 'training', revision: 'r7' };
    const primary = await publishSource([scenario()], meta, BASE_URL);
    const mirror = await publishSource([scenario()], meta, 'https://mirror.example/cynario-source');

    expect(primary.index.source).toMatchObject({ sourceId: 'training', revision: 'r7' });
    expect(mirror.index.source).toMatchObject({ sourceId: 'training', revision: 'r7' });
    expect(primary.index.entries[0].contentUrl).not.toBe(mirror.index.entries[0].contentUrl);
  });

  it('embeds one signed lifecycle statement only at index.source.lifecycle', async () => {
    const identity = await generateIdentity();
    const result = await publishSource(
      [scenario()],
      {
        name: 'Acme',
        sourceId: 'acme/training',
        revision: 'r7',
        lifecycle: {
          sequence: 12,
          state: 'replaced',
          successorUrl: 'https://publisher.example/new/index.json?tenant=alpha',
          reason: 'Training moved to the new catalog.',
          stampedAt: '2026-08-02T14:30:00Z',
        },
      },
      BASE_URL,
      { identity }
    );

    expect(result.index.source.lifecycle).toMatchObject({
      format: 'source-lifecycle/1',
      sourceId: 'acme/training',
      revision: 'r7',
      sequence: 12,
      lifecycle: {
        state: 'replaced',
        successorUrl: 'https://publisher.example/new/index.json?tenant=alpha',
        reason: 'Training moved to the new catalog.',
        stampedAt: '2026-08-02T14:30:00Z',
      },
      signature: { algorithm: 'Ed25519' },
    });
    expect(result.index).not.toHaveProperty('lifecycle');
    expect(result.index.entries[0]).not.toHaveProperty('lifecycle');
    expect(
      JSON.parse(result.files.find((file) => file.path === 'index.json')?.content as string)
    ).toEqual(result.index);
  });

  it('rejects invalid or unsigned lifecycle before producing publisher files', async () => {
    const identity = await generateIdentity();
    const validMeta = {
      name: 'Acme',
      sourceId: 'acme/training',
      revision: 'r7',
    };
    await expect(
      publishSource(
        [scenario()],
        { ...validMeta, lifecycle: { sequence: 1, state: 'replaced' } as never },
        BASE_URL,
        { identity }
      )
    ).rejects.toThrow(/missing-successor/);
    await expect(
      publishSource(
        [scenario()],
        { ...validMeta, lifecycle: { sequence: 1, state: 'withdrawn' } },
        BASE_URL
      )
    ).rejects.toThrow(/signing identity/);
    await expect(
      publishSource(
        [scenario()],
        { name: 'Acme', lifecycle: { sequence: 1, state: 'withdrawn' } },
        BASE_URL,
        { identity }
      )
    ).rejects.toThrow(/sourceId and revision/);
  });

  it('preserves legacy keyed output shape when lifecycle is omitted', async () => {
    const identity = await generateIdentity();
    const result = await publishSource(
      [scenario()],
      { name: 'Acme', sourceId: 'acme/training', revision: 'r7' },
      BASE_URL,
      { identity }
    );
    expect(result.index.source).not.toHaveProperty('lifecycle');
    expect(result.index).not.toHaveProperty('signature');
    expect(result.files.map((file) => file.path).sort()).toEqual([
      'content/scn-1.json',
      'index.json',
    ]);
  });

  it('produces an index.json + one content file per scenario, absolute contentUrl', async () => {
    const result = await publishSource(
      [
        scenario({ id: 'a' }),
        scenario({ id: 'b', meta: { title: 'B', created: 'x', modified: 'x' } as never }),
      ],
      { name: 'Acme', trust: 'org' },
      BASE_URL
    );
    expect(result.skipped).toEqual([]);
    expect(result.files.map((f) => f.path).sort()).toEqual([
      'content/a.json',
      'content/b.json',
      'index.json',
    ]);
    expect(result.index.entries).toHaveLength(2);
    for (const e of result.index.entries) {
      expect(e.contentUrl).toBe(`${BASE_URL}/content/${e.id}.json`);
      expect(e.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(e.sig).toBeUndefined(); // unsigned by default
      expect(e.sceneModes?.totalScenes).toBeGreaterThan(0);
      expect(e.sceneModes?.modes.length).toBeGreaterThan(0);
    }
  });

  it('verifies, deduplicates, and emits Scenario cover bytes with exact hash and focal point', async () => {
    const blob = pngBlob('shared cover');
    const hash = await hashBlob(blob);
    const resolveAsset = vi.fn(async (requested: string) => (requested === hash ? blob : null));
    const coveredA = scenario({
      id: 'covered-a',
      meta: {
        title: 'Covered A',
        created: 'x',
        modified: 'x',
        cover: { image: assetRef(hash), focalPoint: { x: 0.2, y: 0.8 } },
      },
    });
    const coveredB = scenario({
      id: 'covered-b',
      meta: {
        title: 'Covered B',
        created: 'x',
        modified: 'x',
        cover: { image: assetRef(hash), focalPoint: { x: 0.7, y: 0.3 } },
      },
    });

    const result = await publishSource([coveredA, coveredB], { name: 'Covers' }, BASE_URL, {
      resolveAsset,
    });

    expect(resolveAsset).toHaveBeenCalledTimes(1);
    expect(result.files.filter((file) => file.path === `assets/${hash}.png`)).toHaveLength(1);
    expect(result.files.find((file) => file.path === `assets/${hash}.png`)?.content).toBeInstanceOf(
      Uint8Array
    );
    expect(result.index.entries.map((item) => item.cover)).toEqual([
      {
        url: `${BASE_URL}/assets/${hash}.png`,
        sha256: hash,
        mimeType: 'image/png',
        focalPoint: { x: 0.2, y: 0.8 },
      },
      {
        url: `${BASE_URL}/assets/${hash}.png`,
        sha256: hash,
        mimeType: 'image/png',
        focalPoint: { x: 0.7, y: 0.3 },
      },
    ]);
  });

  it('warns and keeps the Scenario when cover bytes are missing, mislabeled, or hash-mismatched', async () => {
    const expected = pngBlob('expected');
    const hash = await hashBlob(expected);
    const covered = scenario({
      id: 'cover-fallback',
      meta: {
        title: 'Cover fallback',
        created: 'x',
        modified: 'x',
        cover: { image: assetRef(hash) },
      },
    });

    for (const resolveAsset of [
      async () => null,
      async () => new Blob(['<svg/>'], { type: 'image/svg+xml' }),
      async () =>
        new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], {
          type: 'image/jpeg',
        }),
      async () => pngBlob('different bytes'),
    ]) {
      const result = await publishSource([covered], { name: 'Covers' }, BASE_URL, {
        resolveAsset,
      });
      expect(result.index.entries).toHaveLength(1);
      expect(result.index.entries[0].cover).toBeUndefined();
      expect(result.files.some((file) => file.path.startsWith('assets/'))).toBe(false);
      expect(result.warnings).toEqual([expect.stringMatching(/generated fallback/)]);
    }
  });

  it('refuses a valid cover above the public consumer byte limit', async () => {
    const bytes = new Uint8Array(20 * 1024 * 1024 + 1);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const blob = new Blob([bytes], { type: 'image/png' });
    const hash = await hashBlob(blob);
    const covered = scenario({
      id: 'oversized-cover',
      meta: {
        title: 'Oversized cover',
        created: 'x',
        modified: 'x',
        cover: { image: assetRef(hash) },
      },
    });

    const result = await publishSource([covered], { name: 'Covers' }, BASE_URL, {
      resolveAsset: async () => blob,
    });

    expect(result.index.entries).toHaveLength(1);
    expect(result.index.entries[0].cover).toBeUndefined();
    expect(result.files.some((file) => file.path.startsWith('assets/'))).toBe(false);
    expect(result.warnings).toEqual([expect.stringMatching(/generated fallback/)]);
  });

  it('never emits trust "official" even if asked — clamps to community/org', async () => {
    const result = await publishSource(
      [scenario()],
      { name: 'X', trust: 'official' as never },
      BASE_URL
    );
    expect(result.index.source.trust).toBe('community');
  });

  it('rejects a relative/invalid baseUrl loudly (a publisher usage error, not a data problem)', async () => {
    await expect(publishSource([scenario()], { name: 'X' }, 'content/')).rejects.toThrow(
      /absolute http/
    );
    await expect(publishSource([scenario()], { name: 'X' }, 'ftp://acme.example')).rejects.toThrow(
      /http/
    );
  });

  it('preserves a valid custom content directory and absolute public contentUrl', async () => {
    const result = await publishSource([scenario({ id: 'safe-id' })], { name: 'X' }, BASE_URL, {
      contentDir: 'scenarios',
    });
    expect(result.files.map((file) => file.path).sort()).toEqual([
      'index.json',
      'scenarios/safe-id.json',
    ]);
    expect(result.index.entries[0].contentUrl).toBe(`${BASE_URL}/scenarios/safe-id.json`);
  });

  it.each(['../escape', '/absolute', 'nested/id', 'nested\\id', '.', '..', 'C:\\escape'])(
    'skips an unsafe scenario id used as a filename segment: %s',
    async (id) => {
      const result = await publishSource(
        [scenario({ id: 'safe' }), scenario({ id })],
        { name: 'X' },
        BASE_URL
      );
      expect(result.index.entries.map((entry) => entry.id)).toEqual(['safe']);
      expect(result.files.map((file) => file.path).sort()).toEqual([
        'content/safe.json',
        'index.json',
      ]);
      expect(result.skipped).toEqual([
        expect.objectContaining({ id, reason: expect.stringMatching(/scenario id/) }),
      ]);
    }
  );

  it.each([
    '',
    '../content',
    '/absolute',
    'nested/content',
    'nested\\content',
    '.',
    '..',
    'C:\\content',
  ])('rejects an unsafe contentDir before producing output: %s', async (contentDir) => {
    await expect(
      publishSource([scenario()], { name: 'X' }, BASE_URL, { contentDir })
    ).rejects.toThrow(/contentDir/);
  });

  it('skips (never throws on) a scenario that fails validateScenario', async () => {
    const bad = { id: 'broken' } as unknown as Scenario; // no nodes/edges
    const result = await publishSource([scenario({ id: 'ok' }), bad], { name: 'X' }, BASE_URL);
    expect(result.index.entries.map((e) => e.id)).toEqual(['ok']);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].id).toBe('broken');
  });

  it('caps the batch at FEDERATION_MAX_ENTRIES and warns', async () => {
    const many = Array.from({ length: FEDERATION_MAX_ENTRIES + 5 }, (_, i) =>
      scenario({ id: `s${i}` })
    );
    const result = await publishSource(many, { name: 'Big' }, BASE_URL);
    expect(result.index.entries).toHaveLength(FEDERATION_MAX_ENTRIES);
    expect(result.warnings.some((w) => w.includes('index cap'))).toBe(true);
  });

  it('skips a single scenario whose content exceeds the per-file cap', async () => {
    const huge = scenario({
      id: 'huge',
      meta: { title: 'x'.repeat(FEDERATION_MAX_ENTRY_CHARS), created: 'x', modified: 'x' } as never,
    });
    const result = await publishSource([scenario({ id: 'ok' }), huge], { name: 'X' }, BASE_URL);
    expect(result.index.entries.map((e) => e.id)).toEqual(['ok']);
    expect(result.skipped.some((s) => s.id === 'huge')).toBe(true);
  });
});

describe('publishSource — signing', () => {
  it('signs every entry with the given identity; publicKey matches the identity', async () => {
    const identity = await generateIdentity();
    const result = await publishSource([scenario()], { name: 'Acme' }, BASE_URL, { identity });
    expect(result.signed).toBe(true);
    expect(result.publicKey).toBe(identity.publicKey);
    for (const e of result.index.entries) {
      expect(e.sig).toMatch(/^[0-9a-f]+$/);
      expect(e.publicKey).toBe(identity.publicKey);
    }
  });

  it('signs lifecycle separately from Scenario content and detects statement tampering', async () => {
    const identity = await generateIdentity();
    const result = await publishSource(
      [scenario()],
      {
        name: 'Acme',
        sourceId: 'acme/training',
        revision: 'r7',
        lifecycle: { sequence: 3, state: 'withdrawn', reason: 'No longer maintained.' },
      },
      BASE_URL,
      { identity }
    );
    const lifecycle = result.index.source.lifecycle;
    expect(lifecycle).toBeDefined();
    if (!lifecycle) throw new Error('Expected lifecycle statement');
    expect(
      await verifyBytes(
        canonicalSourceLifecycleStatementBytes(lifecycle),
        lifecycle.signature.value,
        identity.publicKey
      )
    ).toBe(true);

    for (const tampered of [
      { ...lifecycle, sourceId: 'other/source' },
      { ...lifecycle, revision: 'r8' },
      { ...lifecycle, sequence: 4 },
      { ...lifecycle, lifecycle: { ...lifecycle.lifecycle, reason: 'Changed.' } },
      { ...lifecycle, lifecycle: { state: 'active' as const } },
    ]) {
      expect(
        await verifyBytes(
          canonicalSourceLifecycleStatementBytes(tampered),
          lifecycle.signature.value,
          identity.publicKey
        )
      ).toBe(false);
    }
  });
});

describe('publishSource — ROUND-TRIP through the REAL client verify path', () => {
  it('an unsigned index: fetchIndex + resolveContent (hash verified) load it back byte-correct', async () => {
    const s = scenario({ id: 'roundtrip-1' });
    const result = await publishSource([s], { name: 'Acme', trust: 'org' }, BASE_URL);
    serveResult(result);

    const entries = await fetchIndex(urlSource());
    expect(entries).toHaveLength(1);
    expect(entries[0].id).toBe('roundtrip-1');
    expect(entries[0].hash).toBe(result.index.entries[0].hash);

    const content = await resolveContent(entries[0], urlSource());
    expect(content?.id).toBe('roundtrip-1');
    expect(content?.meta.title).toBe('Fixture Scenario');
  });

  it('loads entries through the real client when a valid publisher identity is declared', async () => {
    const result = await publishSource(
      [scenario({ id: 'roundtrip-identity' })],
      { name: 'Acme', sourceId: 'acme/training', revision: 'r7' },
      BASE_URL
    );
    serveResult(result);

    const entries = await fetchIndex(urlSource());
    expect(entries).toHaveLength(1);
    expect(entries[0].id).toBe('roundtrip-identity');
  });

  it('signed Scenario content verifies through the real client when the publisher key is pinned', async () => {
    const identity = await generateIdentity();
    const s = scenario({ id: 'roundtrip-signed' });
    const result = await publishSource([s], { name: 'Acme' }, BASE_URL, { identity });
    serveResult(result);

    const entries = await fetchIndex(urlSource(identity.publicKey));
    expect(entries).toHaveLength(1);
    const content = await resolveContent(entries[0], urlSource(identity.publicKey));
    expect(content?.id).toBe('roundtrip-signed');
  });

  it('signed Scenario content resolves without a pin but fails closed against the wrong pinned key', async () => {
    const identity = await generateIdentity();
    const impostor = await generateIdentity();
    const s = scenario({ id: 'roundtrip-tamper' });
    const result = await publishSource([s], { name: 'Acme' }, BASE_URL, { identity });
    serveResult(result);

    const entriesNoPin = await fetchIndex(urlSource());
    expect(await resolveContent(entriesNoPin[0], urlSource())).not.toBeNull();

    const entriesWrongPin = await fetchIndex(urlSource(impostor.publicKey));
    expect(await resolveContent(entriesWrongPin[0], urlSource(impostor.publicKey))).toBeNull();
  });

  it('2 scenarios round-trip together (the E2E fixture shape) with hashes distinct and both loadable', async () => {
    const result = await publishSource(
      [
        scenario({ id: 'multi-1' }),
        scenario({
          id: 'multi-2',
          meta: { title: 'Second', created: 'x', modified: 'x' } as never,
        }),
      ],
      { name: 'Acme Pack', trust: 'org' },
      BASE_URL
    );
    serveResult(result);
    const entries = await fetchIndex(urlSource());
    expect(entries.map((e) => e.id).sort()).toEqual(['multi-1', 'multi-2']);
    expect(entries[0].hash).not.toBe(entries[1].hash);
    for (const e of entries) {
      const content = await resolveContent(e, urlSource());
      expect(content?.id).toBe(e.id);
    }
  });
});

describe('parseScenarioFileText', () => {
  it('accepts a wrapped .cynario export ({ cynario, exported, scenario })', () => {
    const s = scenario({ id: 'wrapped' });
    const text = JSON.stringify({ cynario: '2.0', exported: '2026-01-01T00:00:00Z', scenario: s });
    const parsed = parseScenarioFileText(text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.scenario.id).toBe('wrapped');
  });

  it('accepts a bare scenario object', () => {
    const parsed = parseScenarioFileText(JSON.stringify(scenario({ id: 'bare' })));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.scenario.id).toBe('bare');
  });

  it('rejects non-JSON text', () => {
    const parsed = parseScenarioFileText('not json');
    expect(parsed.ok).toBe(false);
  });

  it('rejects a file missing nodes/edges', () => {
    const parsed = parseScenarioFileText(JSON.stringify({ id: 'x', meta: {} }));
    expect(parsed.ok).toBe(false);
  });

  it('rejects empty text', () => {
    expect(parseScenarioFileText('').ok).toBe(false);
    expect(parseScenarioFileText('   ').ok).toBe(false);
  });
});

it('omits unavailable fingerprints, names affected scenarios and refuses requested signing', async () => {
  const identity = await generateIdentity();
  vi.stubGlobal('crypto', {});
  const out = await publishSource([scenario()], { name: 'Community' }, BASE_URL);
  expect(JSON.parse(out.files[0].content as string).entries[0]).not.toHaveProperty('hash');
  expect(out.warnings.join(' ')).toMatch(/Fixture Scenario.*without a fingerprint.*secure/i);
  await expect(
    publishSource([scenario()], { name: 'Community' }, BASE_URL, { identity })
  ).rejects.toThrow(/sign.*secure/i);
});
