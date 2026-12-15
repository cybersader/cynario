/**
 * `.cynario.zip` bundle — build/unpack/commit round trips (video-upload v3).
 *
 * Uses fake-indexeddb for the same reason assetStore.test.ts does (jsdom has no
 * real IndexedDB) and routes Blob construction through node:buffer's Blob so
 * stored blobs survive fake-indexeddb's structuredClone (see that file's header
 * for the full explanation) — the store code under test is unchanged.
 */
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { Blob as NodeBlob } from 'node:buffer';
import { zipSync } from 'fflate';
import type { Scenario } from '@/types/scenario';
import { exportScenario } from '@/lib/storage';
import { putAsset, hashBlob } from './assetStore';
import * as assetStore from './assetStore';
import { DEFAULT_MAX_BYTES, DEFAULT_VIDEO_MAX_BYTES } from './assetRef';
import {
  scenarioAssetDependencies,
  scenarioAssetHashes,
  scenarioNeedsBundle,
  sniffBundleKind,
  buildScenarioBundle,
  prepareScenarioBundle,
  finalizeScenarioBundle,
  authorizeIncompleteMedia,
  IncompleteScenarioMediaError,
  unpackScenarioBundle,
  isUnpackError,
  commitBundleAssets,
  describeDroppedAssets,
  estimateBundleBytes,
  ASSET_BUNDLE_WARN_BYTES,
  ASSET_BUNDLE_IMPORT_LIMITS,
} from './scenarioBundle';

const g = globalThis as { indexedDB?: unknown; Blob?: unknown };
const originalIdb = g.indexedDB;
const originalBlob = g.Blob;

beforeEach(() => {
  g.indexedDB = new IDBFactory();
  g.Blob = NodeBlob;
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(() => {
  g.indexedDB = originalIdb;
  g.Blob = originalBlob;
});

function scenarioWithVideo(src: string, poster?: string): Scenario {
  return {
    id: 's1',
    version: '2.0',
    startNodeId: 'n1',
    meta: { title: 'Vid', created: '2025-01-01', modified: '2025-01-01' },
    nodes: [
      {
        id: 'n1',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Start',
          content: '',
          outputs: [],
          video: { src, ...(poster ? { poster } : {}) },
        },
      },
    ],
    edges: [],
  } as unknown as Scenario;
}

function scenarioWithCover(image: string): Scenario {
  const scenario = plainScenario();
  scenario.id = 'cover-scenario';
  scenario.meta.cover = { image: image as NonNullable<Scenario['meta']['cover']>['image'] };
  return scenario;
}

function plainScenario(): Scenario {
  return {
    id: 's2',
    version: '2.0',
    startNodeId: 'n1',
    meta: { title: 'Plain', created: '2025-01-01', modified: '2025-01-01' },
    nodes: [
      {
        id: 'n1',
        type: 'node',
        position: { x: 0, y: 0 },
        data: { title: 'S', content: '', outputs: [] },
      },
    ],
    edges: [],
  } as unknown as Scenario;
}

function expectBundleRefusal(bytes: Uint8Array, message: RegExp): void {
  const result = unpackScenarioBundle(bytes);
  expect(isUnpackError(result)).toBe(true);
  if (!isUnpackError(result)) return;
  expect(result.error).toMatch(message);
}

function replaceAscii(bytes: Uint8Array, from: string, to: string): Uint8Array {
  expect(to.length).toBe(from.length);
  const copy = bytes.slice();
  const needle = new TextEncoder().encode(from);
  const replacement = new TextEncoder().encode(to);
  for (let i = 0; i <= copy.length - needle.length; i++) {
    if (needle.every((value, offset) => copy[i + offset] === value)) {
      copy.set(replacement, i);
      i += needle.length - 1;
    }
  }
  return copy;
}

function rewriteCentralSizes(
  bytes: Uint8Array,
  sizes: Record<string, { compressed: number; expanded: number }>
): Uint8Array {
  const copy = bytes.slice();
  const view = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
  const decoder = new TextDecoder();
  for (let offset = 0; offset <= copy.length - 46; ) {
    if (view.getUint32(offset, true) !== 0x02014b50) {
      offset++;
      continue;
    }
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const name = decoder.decode(copy.subarray(offset + 46, offset + 46 + nameLength));
    const replacement = sizes[name];
    if (replacement) {
      view.setUint32(offset + 20, replacement.compressed, true);
      view.setUint32(offset + 24, replacement.expanded, true);
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return copy;
}

describe('ordinary video ZIP budgets', () => {
  it('keeps finite video, archive and aggregate caps separate from other entries', () => {
    expect(ASSET_BUNDLE_IMPORT_LIMITS).toMatchObject({
      compressedBytes: 384 * 1024 * 1024,
      assetBytes: 320 * 1024 * 1024,
      expandedBytes: 352 * 1024 * 1024,
      entryBytes: DEFAULT_MAX_BYTES,
      scenarioBytes: 16 * 1024 * 1024,
      manifestBytes: 2 * 1024 * 1024,
      members: 512,
      compressionRatio: 200,
    });
  });
});

describe('scenarioAssetHashes / scenarioNeedsBundle', () => {
  it('finds nothing on a scenario with no video refs', () => {
    expect(scenarioAssetHashes(plainScenario())).toEqual([]);
    expect(scenarioNeedsBundle(plainScenario())).toBe(false);
  });

  it('collects the src AND poster hash, deduped', () => {
    const hash = 'a'.repeat(64);
    const s = scenarioWithVideo(`asset:sha256-${hash}`, `asset:sha256-${hash}`);
    expect(scenarioAssetHashes(s)).toEqual([hash]);
    expect(scenarioNeedsBundle(s)).toBe(true);
  });

  it('ignores a remote https src — only LOCAL asset refs count', () => {
    const s = scenarioWithVideo('https://example.com/v.mp4');
    expect(scenarioAssetHashes(s)).toEqual([]);
    expect(scenarioNeedsBundle(s)).toBe(false);
  });

  it('collects image.src as a Scene-scoped dependency', () => {
    const hash = 'b'.repeat(64);
    const scenario = plainScenario();
    scenario.nodes[0].data.image = {
      v: 1,
      src: `asset:sha256-${hash}`,
      accessibility: { kind: 'decorative' },
    };
    expect(scenarioAssetDependencies(scenario)).toContainEqual({
      hash,
      nodeId: scenario.nodes[0].id,
      field: 'image.src',
    });
    expect(scenarioAssetHashes(scenario)).toEqual([hash]);
  });

  it('collects meta.cover.image as a scenario-scoped dependency', () => {
    const hash = 'c'.repeat(64);
    const scenario = scenarioWithCover(`asset:sha256-${hash}`);
    expect(scenarioAssetDependencies(scenario)).toContainEqual({
      hash,
      nodeId: scenario.id,
      field: 'meta.cover.image',
    });
    expect(scenarioAssetHashes(scenario)).toEqual([hash]);
    expect(scenarioNeedsBundle(scenario)).toBe(true);
  });
});

describe('sniffBundleKind', () => {
  it('reads a bare "{" as legacy JSON', () => {
    expect(sniffBundleKind(new TextEncoder().encode('{"a":1}'))).toBe('json');
  });

  it('skips leading whitespace before sniffing', () => {
    expect(sniffBundleKind(new TextEncoder().encode('  \n\t{"a":1}'))).toBe('json');
  });

  it('reads "PK" as a zip bundle', () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]);
    expect(sniffBundleKind(bytes)).toBe('zip');
  });

  it('reads anything else (or empty) as unknown', () => {
    expect(sniffBundleKind(new TextEncoder().encode('not json or zip'))).toBe('unknown');
    expect(sniffBundleKind(new Uint8Array())).toBe('unknown');
  });
});

describe('build → unpack → commit round trip', () => {
  it('packs a referenced asset and unpacks it byte-identical, mime preserved', async () => {
    const blob = new Blob(['hello video bytes'], { type: 'video/mp4' });
    const hash = await hashBlob(blob);
    const put = await putAsset(blob);
    expect('ref' in put).toBe(true);

    const scenario = scenarioWithVideo(`asset:sha256-${hash}`);
    const scenarioText = JSON.stringify({ scenario });
    const bundle = await buildScenarioBundle(scenario, scenarioText);
    expect(bundle).not.toBeNull();
    const bytes = new Uint8Array(await bundle!.arrayBuffer());
    expect(sniffBundleKind(bytes)).toBe('zip');

    const unpacked = unpackScenarioBundle(bytes);
    expect(isUnpackError(unpacked)).toBe(false);
    if (isUnpackError(unpacked)) return;
    expect(unpacked.scenarioText).toBe(scenarioText); // byte-identical scenario.json member
    expect(unpacked.skipped).toBe(0);
    expect(unpacked.assets).toHaveLength(1);
    expect(unpacked.assets[0].hash).toBe(hash);
    expect(unpacked.assets[0].type).toBe('video/mp4');
    expect(new TextDecoder().decode(unpacked.assets[0].bytes)).toBe('hello video bytes');

    // Commit into a FRESH store (simulating a different device) — writes clean.
    g.indexedDB = new IDBFactory();
    const commit = await commitBundleAssets(unpacked.assets);
    expect(commit).toEqual({ written: 1, dropped: 0 });
    expect(describeDroppedAssets(unpacked.skipped + commit.dropped)).toEqual([]);
  });

  it('embeds the canonical Scenario 3 export after migrating legacy Image and Video regions', async () => {
    const blob = new Blob(['legacy spatial video bytes'], { type: 'video/mp4' });
    const hash = await hashBlob(blob);
    await putAsset(blob);

    const legacy = scenarioWithVideo(`asset:sha256-${hash}`);
    legacy.version = '2.1';
    legacy.nodes[0].data.outputs = [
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
    ] as never;

    const scenarioText = exportScenario(legacy);
    const bundle = await buildScenarioBundle(legacy, scenarioText);
    expect(bundle).not.toBeNull();
    const unpacked = unpackScenarioBundle(new Uint8Array(await bundle!.arrayBuffer()));
    expect(isUnpackError(unpacked)).toBe(false);
    if (isUnpackError(unpacked)) return;

    expect(unpacked.scenarioText).toBe(scenarioText);
    const exported = JSON.parse(unpacked.scenarioText) as {
      cynario: string;
      scenario: Scenario;
    };
    expect(exported.cynario).toBe('3.0');
    expect(exported.scenario.version).toBe('3.0');
    const [imageOutput, videoOutput] = exported.scenario.nodes[0].data.outputs ?? [];
    expect(imageOutput.presentations?.image).toEqual({
      v: 2,
      geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
    });
    expect(videoOutput.presentations?.video).toMatchObject({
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
    });
    expect(videoOutput.metadata).toEqual({ source: 'legacy' });
  });

  it('preserves current polygon points byte-for-byte through export and ZIP packaging', async () => {
    const blob = new Blob(['current polygon video bytes'], { type: 'video/mp4' });
    const hash = await hashBlob(blob);
    await putAsset(blob);

    const current = scenarioWithVideo(`asset:sha256-${hash}`);
    current.version = '3.0';
    const points = [
      { x: 0.125, y: 0.25 },
      { x: 0.875, y: 0.25 },
      { x: 0.5, y: 0.8125 },
    ];
    current.nodes[0].data.outputs = [
      {
        id: 'current-polygon',
        type: 'button',
        label: 'Current polygon',
        presentations: {
          image: {
            v: 2,
            geometry: { kind: 'polygon', points },
          },
        },
      },
    ];

    const scenarioText = exportScenario(current);
    const bundle = await buildScenarioBundle(current, scenarioText);
    expect(bundle).not.toBeNull();
    const unpacked = unpackScenarioBundle(new Uint8Array(await bundle!.arrayBuffer()));
    expect(isUnpackError(unpacked)).toBe(false);
    if (isUnpackError(unpacked)) return;

    expect(unpacked.scenarioText).toBe(scenarioText);
    const exported = JSON.parse(unpacked.scenarioText) as { scenario: Scenario };
    expect(exported.scenario.nodes[0].data.outputs?.[0].presentations?.image?.geometry).toEqual({
      kind: 'polygon',
      points,
    });
  });

  it('packs and restores cover and Image Scene rasters through the same portable bundle path', async () => {
    const coverBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const imageBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    const coverBlob = new Blob([coverBytes], { type: 'image/png' });
    const imageBlob = new Blob([imageBytes], { type: 'image/webp' });
    const coverHash = await hashBlob(coverBlob);
    const imageHash = await hashBlob(imageBlob);
    await putAsset(coverBlob);
    await putAsset(imageBlob);
    const scenario = scenarioWithCover(`asset:sha256-${coverHash}`);
    scenario.nodes[0].data.sceneMode = 'image';
    scenario.nodes[0].data.image = {
      v: 1,
      src: `asset:sha256-${imageHash}`,
      accessibility: { kind: 'described', description: 'A rack' },
    };
    const scenarioText = JSON.stringify({ scenario });

    const bundle = await buildScenarioBundle(scenario, scenarioText);
    expect(bundle).not.toBeNull();
    const unpacked = unpackScenarioBundle(new Uint8Array(await bundle!.arrayBuffer()));
    expect(isUnpackError(unpacked)).toBe(false);
    if (isUnpackError(unpacked)) return;
    expect(unpacked.scenarioText).toBe(scenarioText);
    expect(unpacked.assets).toHaveLength(2);
    expect(unpacked.assets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ hash: coverHash, type: 'image/png' }),
        expect.objectContaining({ hash: imageHash, type: 'image/webp' }),
      ])
    );

    g.indexedDB = new IDBFactory();
    await expect(
      commitBundleAssets(unpacked.assets, new Set([imageHash]), {
        decodeImageDimensions: async () => ({ width: 640, height: 360 }),
      })
    ).resolves.toEqual({ written: 2, dropped: 0 });
  });

  it('returns null when the scenario has no stored-asset refs (plain export stays plain)', async () => {
    const scenario = plainScenario();
    const bundle = await buildScenarioBundle(scenario, JSON.stringify({ scenario }));
    expect(bundle).toBeNull();
  });

  it('refuses silent omission; all-unavailable rescue stays a ZIP with its original references', async () => {
    const hash = 'b'.repeat(64);
    const scenario = scenarioWithVideo(`asset:sha256-${hash}`);
    const content = exportScenario(scenario);
    await expect(buildScenarioBundle(scenario, content)).rejects.toBeInstanceOf(
      IncompleteScenarioMediaError
    );
    const prepared = await prepareScenarioBundle(scenario, content);
    expect(prepared.omissions).toEqual([{ hash, references: ['Scene “Start”: video.src'] }]);
    expect(() => finalizeScenarioBundle(prepared)).toThrow(IncompleteScenarioMediaError);
    const other = await prepareScenarioBundle(scenario, content);
    expect(() => finalizeScenarioBundle(other, authorizeIncompleteMedia(prepared))).toThrow(
      IncompleteScenarioMediaError
    );
    const bundle = finalizeScenarioBundle(prepared, authorizeIncompleteMedia(prepared));
    expect(bundle).not.toBeNull();
    const unpacked = unpackScenarioBundle(new Uint8Array(await bundle!.arrayBuffer()));
    expect(isUnpackError(unpacked)).toBe(false);
    if (isUnpackError(unpacked)) return;
    expect(unpacked.assets).toHaveLength(0);
    expect(unpacked.scenarioText).toBe(content);
  });

  it('turns real verify-on-read corruption into omission evidence, not a silently incomplete ZIP', async () => {
    const hash = await hashBlob(new Blob(['original'], { type: 'video/mp4' }));
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('cynario-assets', 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore('assets', { keyPath: 'hash' });
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('assets', 'readwrite');
        tx.objectStore('assets').put({
          hash,
          blob: new Blob(['tampered'], { type: 'video/mp4' }),
          type: 'video/mp4',
          size: 8,
          createdAt: '2026-01-01',
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
    const scenario = scenarioWithVideo(`asset:sha256-${hash}`);
    const prepared = await prepareScenarioBundle(scenario, exportScenario(scenario));
    expect(prepared.omissions).toEqual([{ hash, references: ['Scene “Start”: video.src'] }]);
    expect(() => finalizeScenarioBundle(prepared)).toThrow(IncompleteScenarioMediaError);
  });

  it('deduplicates reads and retains scene/field evidence even after live edits', async () => {
    const hash = 'c'.repeat(64);
    const scenario = scenarioWithVideo(`asset:sha256-${hash}`, `asset:sha256-${hash}`);
    scenario.meta.cover = { image: `asset:sha256-${hash}` };
    const read = vi.spyOn(assetStore, 'getAsset').mockRejectedValue(new Error('unreadable'));
    const content = exportScenario(scenario);
    const prepared = await prepareScenarioBundle(scenario, content);
    scenario.nodes[0].data.title = 'Changed later';
    expect(read).toHaveBeenCalledTimes(1);
    expect(prepared.omissions[0].references).toEqual([
      'Scenario cover: meta.cover.image',
      'Scene “Start”: video.src',
      'Scene “Start”: video.poster',
    ]);
    const bundle = finalizeScenarioBundle(prepared, authorizeIncompleteMedia(prepared));
    const unpacked = unpackScenarioBundle(new Uint8Array(await bundle!.arrayBuffer()));
    if (isUnpackError(unpacked)) throw new Error(unpacked.error);
    expect(unpacked.scenarioText).toBe(content);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('retains verified bytes when media disappears after preparation', async () => {
    const blob = new Blob(['media'], { type: 'video/mp4' });
    const hash = await hashBlob(blob);
    const read = vi.spyOn(assetStore, 'getAsset').mockResolvedValue(blob);
    const scenario = scenarioWithVideo(`asset:sha256-${hash}`);
    const prepared = await prepareScenarioBundle(scenario, exportScenario(scenario));
    read.mockResolvedValue(null);
    const bundle = finalizeScenarioBundle(prepared);
    const unpacked = unpackScenarioBundle(new Uint8Array(await bundle!.arrayBuffer()));
    if (isUnpackError(unpacked)) throw new Error(unpacked.error);
    expect(unpacked.assets.map((asset) => asset.hash)).toEqual([hash]);
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('commitBundleAssets — fail-closed on a corrupt/tampered asset', () => {
  it.each(['video/mp4', 'VIDEO/MP4', 'image/png'])(
    'uses the ordinary video cap only for video MIME (%s)',
    async (type) => {
      const bytes = new TextEncoder().encode('ordinary-media');
      const hash = await hashBlob(new Blob([bytes], { type }));
      const write = vi.spyOn(assetStore, 'putAsset');
      expect(await commitBundleAssets([{ hash, type, bytes }])).toEqual({ written: 1, dropped: 0 });
      expect(write.mock.calls[0]?.[1]).toEqual(
        type.toLowerCase().startsWith('video/')
          ? { allow: ['video/'], maxBytes: DEFAULT_VIDEO_MAX_BYTES }
          : undefined
      );
    }
  );
  it('drops an asset whose bytes do not hash to the name it was shipped under', async () => {
    const claimedHash = 'c'.repeat(64); // NOT the real hash of the bytes below
    const commit = await commitBundleAssets([
      { hash: claimedHash, type: 'video/mp4', bytes: new TextEncoder().encode('tampered bytes') },
    ]);
    expect(commit).toEqual({ written: 0, dropped: 1 });
    expect(describeDroppedAssets(commit.dropped)).toEqual([
      "1 media file in this bundle couldn't be verified and was skipped. The scenario still imports: affected video/images will show a placeholder until re-uploaded.",
    ]);
  });

  it('applies the Image Scene byte cap when the scenario identifies an Image asset', async () => {
    const oversized = new Uint8Array(25 * 1024 * 1024 + 1);
    oversized.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const blob = new Blob([oversized], { type: 'image/png' });
    const hash = await hashBlob(blob);
    const commit = await commitBundleAssets(
      [{ hash, type: 'image/png', bytes: oversized }],
      new Set([hash]),
      { decodeImageDimensions: async () => ({ width: 640, height: 360 }) }
    );
    expect(commit).toEqual({ written: 0, dropped: 1 });
  });

  it('fully inspects Image Scene rasters before writing bundle bytes', async () => {
    const animated = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x0c, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x41, 0x4e, 0x49, 0x4d, 0, 0,
      0, 0,
    ]);
    const animatedBlob = new Blob([animated], { type: 'image/webp' });
    const animatedHash = await hashBlob(animatedBlob);
    await expect(
      commitBundleAssets(
        [{ hash: animatedHash, type: 'image/webp', bytes: animated }],
        new Set([animatedHash]),
        { decodeImageDimensions: async () => ({ width: 640, height: 360 }) }
      )
    ).resolves.toEqual({ written: 0, dropped: 1 });

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const pngBlob = new Blob([png], { type: 'image/png' });
    const pngHash = await hashBlob(pngBlob);
    await expect(
      commitBundleAssets([{ hash: pngHash, type: 'image/png', bytes: png }], new Set([pngHash]), {
        decodeImageDimensions: async () => ({ width: 9000, height: 1 }),
      })
    ).resolves.toEqual({ written: 0, dropped: 1 });
  });

  it('pluralizes the notice for more than one drop', () => {
    expect(describeDroppedAssets(3)[0]).toContain('3 media files');
    expect(describeDroppedAssets(3)[0]).toContain('were skipped');
  });

  it('describeDroppedAssets(0) is empty — nothing to say when nothing was dropped', () => {
    expect(describeDroppedAssets(0)).toEqual([]);
  });
});

describe('unpackScenarioBundle — untrusted zip handling', () => {
  it('refuses a corrupt/foreign zip', () => {
    const result = unpackScenarioBundle(new Uint8Array([1, 2, 3, 4, 5]));
    expect(isUnpackError(result)).toBe(true);
  });

  it('refuses compressed input above the hard cap before asking fflate to inspect it', () => {
    const oversized = new Proxy(new Uint8Array([0x50, 0x4b]), {
      get(target, property) {
        if (property === 'length') return ASSET_BUNDLE_IMPORT_LIMITS.compressedBytes + 1;
        return Reflect.get(target, property, target);
      },
    });
    expectBundleRefusal(oversized, /too large.*compressed bytes/i);
  });

  it('refuses an archive above the member-count cap before extracting any member', () => {
    const fillers = Object.fromEntries(
      Array.from({ length: ASSET_BUNDLE_IMPORT_LIMITS.members }, (_, i) => [
        `extra-${i}.txt`,
        new Uint8Array(),
      ])
    );
    const zipped = zipSync({
      'scenario.json': new TextEncoder().encode('{}'),
      ...fillers,
    });
    expectBundleRefusal(zipped, /more than 512 members/i);
  });

  it('refuses path traversal instead of normalizing or ignoring it', () => {
    const zipped = zipSync({
      'scenario.json': new TextEncoder().encode('{}'),
      '../outside.txt': new TextEncoder().encode('no'),
    });
    expectBundleRefusal(zipped, /traversal|invalid path segment/i);
  });

  it('refuses member paths beyond the total path limit', () => {
    const overlong = 'x'.repeat(ASSET_BUNDLE_IMPORT_LIMITS.pathChars + 1);
    const zipped = zipSync({
      'scenario.json': new TextEncoder().encode('{}'),
      [overlong]: new Uint8Array(),
    });
    expectBundleRefusal(zipped, /path.*longer/i);
  });

  it('refuses an individual member-name segment beyond its limit', () => {
    const overlongSegment = 'x'.repeat(ASSET_BUNDLE_IMPORT_LIMITS.segmentChars + 1);
    const zipped = zipSync({
      'scenario.json': new TextEncoder().encode('{}'),
      [overlongSegment]: new Uint8Array(),
    });
    expectBundleRefusal(zipped, /invalid path segment/i);
  });

  it('refuses duplicate member names before fflate can overwrite one in its output object', () => {
    const zipped = zipSync({
      'scenario.json': new TextEncoder().encode('{}'),
      'scenario.jsox': new TextEncoder().encode('{"other":true}'),
    });
    const duplicated = replaceAscii(zipped, 'scenario.jsox', 'scenario.json');
    expectBundleRefusal(duplicated, /duplicate member path/i);
  });

  it('refuses a member whose declared expanded size exceeds its entry-specific cap', () => {
    const zipped = zipSync({
      'scenario.json': [new TextEncoder().encode('{}'), { level: 0 }],
    });
    const overLimit = ASSET_BUNDLE_IMPORT_LIMITS.scenarioBytes + 1;
    const forged = rewriteCentralSizes(zipped, {
      'scenario.json': { compressed: overLimit, expanded: overLimit },
    });
    expectBundleRefusal(forged, /expands beyond.*limit.*scenario\.json/i);
  });

  it.each<[string, number]>([
    [`assets/${'a'.repeat(64)}`, ASSET_BUNDLE_IMPORT_LIMITS.assetBytes],
    ['unknown.bin', ASSET_BUNDLE_IMPORT_LIMITS.entryBytes],
  ])('refuses %s above its separate entry cap before allocation', (name, cap) => {
    const zipped = zipSync({
      'scenario.json': [new TextEncoder().encode('{}'), { level: 0 }],
      [name]: [new Uint8Array([1]), { level: 0 }],
    });
    const forged = rewriteCentralSizes(zipped, {
      [name]: { compressed: cap + 1, expanded: cap + 1 },
    });
    expectBundleRefusal(forged, /expands beyond.*limit/i);
  });

  it('preflights aggregate expanded size before materializing earlier members', () => {
    const zipped = zipSync({
      'one.bin': [new Uint8Array([1]), { level: 0 }],
      'two.bin': [new Uint8Array([2]), { level: 0 }],
      'three.bin': [new Uint8Array([3]), { level: 0 }],
      'scenario.json': [new TextEncoder().encode('{}'), { level: 0 }],
    });
    const each = Math.floor(ASSET_BUNDLE_IMPORT_LIMITS.expandedBytes / 3) + 1;
    const forged = rewriteCentralSizes(zipped, {
      'one.bin': { compressed: each, expanded: each },
      'two.bin': { compressed: each, expanded: each },
      'three.bin': { compressed: each, expanded: each },
    });
    expectBundleRefusal(forged, /aggregate limit/i);
  });

  it('refuses a highly compressible member above the compression-ratio limit', () => {
    const zipped = zipSync({ 'scenario.json': new Uint8Array(1024 * 1024) }, { level: 9 });
    expectBundleRefusal(zipped, /compression-ratio limit/i);
  });

  it('keeps compatible safe extra members without materializing them', () => {
    const zipped = zipSync({
      'scenario.json': new TextEncoder().encode('{"scenario":{}}'),
      'readme.txt': new TextEncoder().encode('ignored safely'),
    });
    const result = unpackScenarioBundle(zipped);
    expect(isUnpackError(result)).toBe(false);
    if (isUnpackError(result)) return;
    expect(result.scenarioText).toBe('{"scenario":{}}');
    expect(result.assets).toEqual([]);
    expect(result.skipped).toBe(0);
  });

  it('refuses a zip missing scenario.json', async () => {
    const zipped = zipSync({ 'readme.txt': new TextEncoder().encode('hi') });
    const result = unpackScenarioBundle(zipped);
    expect(isUnpackError(result)).toBe(true);
    if (!isUnpackError(result)) return;
    expect(result.error).toMatch(/scenario\.json/);
  });

  it('drops an asset member whose manifest-declared mime is outside the allowlist (untrusted manifest)', async () => {
    const hash = 'd'.repeat(64);
    const zipped = zipSync({
      'scenario.json': new TextEncoder().encode('{"scenario":{}}'),
      [`assets/${hash}`]: new TextEncoder().encode('payload'),
      'manifest.json': new TextEncoder().encode(
        JSON.stringify({ assets: { [hash]: { type: 'application/x-msdownload' } } })
      ),
    });
    const result = unpackScenarioBundle(zipped);
    expect(isUnpackError(result)).toBe(false);
    if (isUnpackError(result)) return;
    expect(result.assets).toHaveLength(0);
    expect(result.skipped).toBe(1);
  });

  it('drops an asset member with no manifest entry at all (unknown mime → cannot restore)', async () => {
    const hash = 'e'.repeat(64);
    const zipped = zipSync({
      'scenario.json': new TextEncoder().encode('{"scenario":{}}'),
      [`assets/${hash}`]: new TextEncoder().encode('payload'),
    });
    const result = unpackScenarioBundle(zipped);
    expect(isUnpackError(result)).toBe(false);
    if (isUnpackError(result)) return;
    expect(result.assets).toHaveLength(0);
    expect(result.skipped).toBe(1);
  });
});

describe('estimateBundleBytes', () => {
  it('is just the scenario text size when there is nothing to bundle', async () => {
    const text = JSON.stringify({ scenario: plainScenario() });
    const est = await estimateBundleBytes(plainScenario(), text);
    expect(est).toBe(new TextEncoder().encode(text).length);
  });

  it('adds the referenced assets’ stored sizes', async () => {
    const blob = new Blob(['0123456789'], { type: 'video/mp4' }); // 10 bytes
    const hash = await hashBlob(blob);
    await putAsset(blob);
    const scenario = scenarioWithVideo(`asset:sha256-${hash}`);
    const text = 'x'.repeat(50);
    const est = await estimateBundleBytes(scenario, text);
    expect(est).toBe(50 + 10);
    expect(est).toBeLessThan(ASSET_BUNDLE_WARN_BYTES); // sanity: test fixtures are tiny
  });
});
