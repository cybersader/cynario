import { afterEach, describe, expect, it, vi } from 'vitest';
import { unzipSync } from 'fflate';
import * as fflate from 'fflate';
import * as assetRef from '@/lib/assets/assetRef';
import * as assetInventory from './assetInventory';
import type { Scenario } from '@/types/scenario';
import { SCHEMA_VERSION } from '@/types/schemaVersion';
import { scenarioContentFingerprint } from '@/lib/learning/contentFingerprint';
import { prepareScenarioForEmission } from '@/lib/storage';
import { scorm12Identifiers } from './identifiers';
import { createScorm12Manifest } from './manifest';
import { inspectScenarioPackageClosure } from './packageClosure';
import { collectScorm12Assets } from './assetInventory';
import {
  assertSafePackagePath,
  assertUniqueSafePackagePaths,
  sanitizeScorm12Filename,
  SCORM12_FONT_PATHS,
  SCORM12_PACKAGE_LIMITS,
} from './paths';
import { buildScorm12PackageArchive } from './package';
import { validateScorm12ManifestStructure, validateScorm12PackageZip } from './packageValidation';

// Keep real ZIP behavior by default, with configurable seams for metadata-only boundaries.
vi.mock('fflate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fflate')>();
  return { ...actual, zipSync: vi.fn(actual.zipSync), unzipSync: vi.fn(actual.unzipSync) };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(fflate.zipSync).mockReset();
  vi.mocked(fflate.unzipSync).mockReset();
});

const fingerprint = `sha256-${'0123456789abcdef'.repeat(4)}` as const;

function scenario(title = 'Incident & <Recovery>'): Scenario {
  return {
    id: 'scenario-1',
    version: SCHEMA_VERSION,
    startNodeId: 'start',
    meta: {
      title,
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-02T00:00:00.000Z',
    },
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: { title: 'Start', content: 'Begin', outputs: [] },
      },
    ],
    edges: [],
  };
}

function runtime() {
  return [
    { path: 'runtime/entry-ab12.js', bytes: 'console.log("sco")' },
    { path: 'runtime/styles-cd34.css', bytes: 'body{}' },
  ];
}

function fonts() {
  return SCORM12_FONT_PATHS.map((path) => ({ path, bytes: new Uint8Array([1, 2, 3]) }));
}

describe('SCORM 1.2 deterministic identifiers and manifest', () => {
  it('uses the first 24 fingerprint hex characters for all identifiers', () => {
    expect(scorm12Identifiers(fingerprint)).toEqual({
      manifest: 'MANIFEST_0123456789abcdef01234567',
      organization: 'ORG_0123456789abcdef01234567',
      item: 'ITEM_0123456789abcdef01234567',
      resource: 'RES_0123456789abcdef01234567',
    });
  });

  it('emits one escaped organization/item/SCO and an exact sorted file inventory', () => {
    const files = ['runtime/entry-ab12.js', 'index.html', 'content/scenario.json'];
    const xml = createScorm12Manifest({ fingerprint, title: 'A & <B>', packageFiles: files });
    expect(xml).toContain('<title>A &amp; &lt;B&gt;</title>');
    expect(xml.match(/<organization\b/g)).toHaveLength(1);
    expect(xml.match(/<item\b/g)).toHaveLength(1);
    expect(xml.match(/<resource\b/g)).toHaveLength(1);
    expect(xml.match(/<file\b/g)).toHaveLength(files.length);
    expect(validateScorm12ManifestStructure(xml, fingerprint, files)).toEqual({
      ok: true,
      errors: [],
    });
  });
});

describe('SCORM 1.2 paths and package closure', () => {
  it('sanitizes an ASCII download filename and rejects unsafe/colliding paths', () => {
    expect(sanitizeScorm12Filename('  Résumé / IR: “One”  ')).toBe('resume-ir-one.scorm12.zip');
    expect(() => assertSafePackagePath('../evil.js')).toThrow(/unsafe/i);
    expect(() => assertSafePackagePath('/root.js')).toThrow(/unsafe/i);
    expect(() => assertUniqueSafePackagePaths(['runtime/A.js', 'runtime/a.js'])).toThrow(/collid/i);
  });

  it('blocks remote/root video and external slide dependencies', () => {
    const value = scenario();
    value.nodes[0].data.video = {
      src: 'https://example.test/video.mp4',
      poster: '/poster.png',
    };
    value.nodes[0].data.sceneMode = 'slides';
    value.nodes[0].data.content = '![external](https://example.test/a.png)';
    expect(inspectScenarioPackageClosure(value).map((issue) => issue.field)).toEqual([
      'video.src',
      'video.poster',
      'slides.content',
    ]);
  });

  it.each([
    '![outside](../outside.png)',
    '[handout](relative.pdf)',
    '<img src="nested/image.png">',
    '<style>@font-face { src: url(relative.woff2) }</style>',
  ])('blocks relative slide resource %s', (content) => {
    const value = scenario();
    value.nodes[0].data.sceneMode = 'slides';
    value.nodes[0].data.content = content;
    expect(inspectScenarioPackageClosure(value)).toEqual([
      expect.objectContaining({ field: 'slides.content' }),
    ]);
  });
});

describe('SCORM 1.2 video size policy', () => {
  const hash = 'a'.repeat(64);
  const assetPath = `content/assets/${hash}`;
  const videoSizes = [286_000_000, 286 * 1024 * 1024, assetRef.DEFAULT_VIDEO_MAX_BYTES];

  // These are metadata-only boundaries, not large-file storage or ZIP roundtrips.
  it.each(videoSizes)('admits video metadata size %i to integrity verification', async (size) => {
    const value = scenario();
    value.nodes[0].data.video = { src: `asset:sha256-${hash}` };
    const blob = new Blob(['tiny fixture'], { type: 'video/mp4' });
    Object.defineProperty(blob, 'size', { value: size });
    const integrity = vi
      .spyOn(assetRef, 'hashBlob')
      .mockRejectedValue(new Error('Reached integrity verification'));
    await expect(collectScorm12Assets(value, async () => blob)).rejects.toThrow(
      'Reached integrity verification'
    );
    expect(integrity).toHaveBeenCalledWith(blob);
  });

  it.each([
    ['video/mp4', assetRef.DEFAULT_VIDEO_MAX_BYTES + 1, 'max 320 MB'],
    ['image/png', assetRef.DEFAULT_MAX_BYTES + 1, 'max 200 MB'],
    ['application/octet-stream', 286_000_000, 'max 200 MB'],
    ['video/mp4', 0, 'empty'],
  ])('retains collection rejection for %s at %i bytes', async (type, size, message) => {
    const value = scenario();
    value.nodes[0].data.video = { src: `asset:sha256-${hash}` };
    const blob = new Blob(['tiny fixture'], { type });
    Object.defineProperty(blob, 'size', { value: size });
    const integrity = vi.spyOn(assetRef, 'hashBlob');
    await expect(collectScorm12Assets(value, async () => blob)).rejects.toThrow(message);
    expect(integrity).not.toHaveBeenCalled();
  });

  it('retains the 25 MiB passive raster cap', async () => {
    const value = scenario();
    value.nodes[0].data.video = { src: '', poster: `asset:sha256-${hash}` };
    const blob = new Blob(['tiny fixture'], { type: 'image/png' });
    Object.defineProperty(blob, 'size', { value: 25 * 1024 * 1024 + 1 });
    vi.spyOn(assetRef, 'hashBlob').mockResolvedValue(hash);
    await expect(collectScorm12Assets(value, async () => blob)).rejects.toThrow(
      /passive raster validation/
    );
  });

  const members = [
    ...videoSizes.map((size) => [assetPath, size, true] as const),
    [assetPath, assetRef.DEFAULT_VIDEO_MAX_BYTES + 1, false] as const,
    ['runtime/large.js', assetRef.DEFAULT_MAX_BYTES, true] as const,
    ['runtime/large.js', assetRef.DEFAULT_MAX_BYTES + 1, false] as const,
    ['content/assets/not-a-hash', assetRef.DEFAULT_MAX_BYTES + 1, false] as const,
    [`protected/assets/${hash}`, assetRef.DEFAULT_MAX_BYTES + 1, false] as const,
  ];

  it.each(members)(
    'checks assembly member %s at %i bytes (accepted=%s)',
    async (path, size, accepted) => {
      const value = scenario();
      vi.spyOn(assetInventory, 'collectScorm12Assets').mockResolvedValue({
        manifest: { format: 'cynario-assets/1', assets: [] },
        assets: [
          {
            manifest: {
              hash,
              path: path as `content/assets/${string}`,
              type: 'video/mp4',
              size,
              sha256: hash,
              uses: [],
            },
            bytes: { length: size } as Uint8Array,
          },
        ],
      });
      const zipper = vi.spyOn(fflate, 'zipSync').mockImplementation(() => {
        throw new Error('Reached ZIP generation');
      });
      await expect(
        buildScorm12PackageArchive({
          scenario: value,
          fingerprint: await scenarioContentFingerprint(value),
          runtimeVersion: '0.9.0-alpha.1',
          scorePolicy: { kind: 'none' },
          indexHtml: '<!doctype html>',
          runtime: runtime(),
          fonts: fonts(),
          license: 'Apache License',
          notices: '# Third-party notices',
        })
      ).rejects.toThrow(accepted ? 'Reached ZIP generation' : 'SCORM package member is too large');
      expect(zipper).toHaveBeenCalledTimes(accepted ? 1 : 0);
    }
  );

  it.each(members)(
    'checks final ZIP metadata %s at %i bytes (accepted=%s)',
    (path, size, accepted) => {
      vi.spyOn(fflate, 'unzipSync').mockImplementation((_bytes, options) => {
        options?.filter?.({ name: path, size: 1, originalSize: size, compression: 0 });
        return {};
      });
      const result = validateScorm12PackageZip(new Uint8Array([1]), fingerprint);
      // Accepted size metadata reaches required-member validation; no huge extraction is performed.
      expect(result.errors.some((message) => message.includes('member is too large'))).toBe(
        !accepted
      );
      if (accepted) expect(result.errors).toContain('SCORM package is missing imsmanifest.xml.');
    }
  );

  it('preserves finite SCORM aggregate and generic member limits', () => {
    expect(SCORM12_PACKAGE_LIMITS).toMatchObject({
      memberBytes: assetRef.DEFAULT_MAX_BYTES,
      expandedBytes: 512 * 1024 * 1024,
      compressedBytes: 512 * 1024 * 1024,
      members: 512,
      pathChars: 240,
      segmentChars: 96,
    });
  });

  it('packages and validates a real tiny local video without changing its bytes', async () => {
    const value = scenario();
    const blob = new Blob(['tiny local video fixture'], { type: 'video/mp4' });
    const actualHash = await assetRef.hashBlob(blob);
    value.nodes[0].data.video = { src: `asset:sha256-${actualHash}` };
    const built = await buildScorm12PackageArchive({
      scenario: value,
      fingerprint: await scenarioContentFingerprint(prepareScenarioForEmission(value)),
      runtimeVersion: '0.9.0-alpha.1',
      scorePolicy: { kind: 'none' },
      indexHtml: '<!doctype html>',
      runtime: runtime(),
      fonts: fonts(),
      license: 'Apache License',
      notices: '# Third-party notices',
      getAsset: async () => blob,
    });
    expect(unzipSync(built.bytes)[`content/assets/${actualHash}`]).toEqual(
      new Uint8Array(await blob.arrayBuffer())
    );
    expect(built.assetManifest.assets[0]).toMatchObject({ type: 'video/mp4', size: blob.size });
    expect(validateScorm12PackageZip(built.bytes, built.descriptor.content.fingerprint)).toEqual({
      ok: true,
      errors: [],
    });
  });
});

describe('SCORM 1.2 strict assets and ZIP package', () => {
  it('refuses when a referenced local asset is missing', async () => {
    const value = scenario();
    const hash = 'a'.repeat(64);
    value.nodes[0].data.video = { src: `asset:sha256-${hash}` };
    await expect(collectScorm12Assets(value, async () => null)).rejects.toThrow(/missing/i);
  });

  it('builds byte-deterministically with canonical bare Scenario JSON and locked metadata', async () => {
    const value = scenario();
    value.nodes[0].data.perspectiveContext = 'SCORM-PERSPECTIVE-MARKER';
    value.nodes[0].data.presenterNotes = 'SCORM-PRESENTER-NOTES-MARKER';
    value.nodes[0].data.aiGuidance = 'SCORM-AI-GUIDANCE-MARKER';
    value.facilitation = {
      v: 1,
      runtimeSharingDefault: 'full',
      supportDocuments: [
        {
          id: '88888888-8888-4888-8888-888888888888',
          title: 'SCORM-SUPPORT-TITLE-MARKER',
          content: 'SCORM-SUPPORT-CONTENT-MARKER',
        },
      ],
    };
    value.nodes[0].data.outputs = [
      {
        id: 'polygon-region',
        type: 'button',
        label: 'Inspect console',
        presentations: {
          image: {
            v: 2,
            geometry: {
              kind: 'polygon',
              points: [
                { x: 0.1, y: 0.2 },
                { x: 0.8, y: 0.2 },
                { x: 0.4, y: 0.8 },
              ],
            },
          },
        },
      },
    ];
    const packageFingerprint = await scenarioContentFingerprint(value);
    const input = {
      scenario: value,
      fingerprint: packageFingerprint,
      runtimeVersion: '0.9.0-alpha.1',
      scorePolicy: { kind: 'none' as const },
      indexHtml: '<!doctype html><script type="module" src="./runtime/entry-ab12.js"></script>',
      runtime: runtime(),
      fonts: fonts(),
      license: 'Apache License',
      notices: '# Third-party notices',
      getAsset: async () => null,
    };
    const first = await buildScorm12PackageArchive(input);
    const second = await buildScorm12PackageArchive(input);
    expect(first.bytes).toEqual(second.bytes);
    expect(first.sha256).toBe(second.sha256);
    expect(first.filename).toBe('incident-recovery.scorm12.zip');
    expect(validateScorm12PackageZip(first.bytes, packageFingerprint)).toEqual({
      ok: true,
      errors: [],
    });

    const files = unzipSync(first.bytes);
    const descriptor = JSON.parse(new TextDecoder().decode(files['content/package.json']));
    const bareScenario = JSON.parse(new TextDecoder().decode(files['content/scenario.json']));
    const assetManifest = JSON.parse(
      new TextDecoder().decode(files['content/asset-manifest.json'])
    );
    expect(descriptor).toEqual({
      adapterVersion: 1,
      assetsManifest: 'content/asset-manifest.json',
      content: {
        entry: 'content/scenario.json',
        fingerprint: packageFingerprint,
        id: 'scenario-1',
        kind: 'scenario',
        title: 'Incident & <Recovery>',
        version: SCHEMA_VERSION,
      },
      format: 'cynario-learning-package/1',
      host: { scorePolicy: { kind: 'none' } },
      hostProfile: 'scorm-1.2',
      resumeCodecVersion: 1,
      runtime: { kind: 'cynario-player', version: '0.9.0-alpha.1' },
    });
    expect(bareScenario.id).toBe('scenario-1');
    expect(bareScenario.scenario).toBeUndefined();
    expect(bareScenario.exported).toBeUndefined();
    expect(bareScenario.version).toBe('3.0');
    expect(bareScenario.nodes[0].data).toMatchObject({
      perspectiveContext: 'SCORM-PERSPECTIVE-MARKER',
      presenterNotes: 'SCORM-PRESENTER-NOTES-MARKER',
      aiGuidance: 'SCORM-AI-GUIDANCE-MARKER',
    });
    expect(bareScenario.facilitation).toEqual({
      v: 1,
      runtimeSharingDefault: 'full',
      supportDocuments: [
        {
          id: '88888888-8888-4888-8888-888888888888',
          title: 'SCORM-SUPPORT-TITLE-MARKER',
          content: 'SCORM-SUPPORT-CONTENT-MARKER',
        },
      ],
    });
    expect(bareScenario.nodes[0].data.outputs[0].presentations.image.geometry).toEqual({
      kind: 'polygon',
      points: [
        { x: 0.1, y: 0.2 },
        { x: 0.8, y: 0.2 },
        { x: 0.4, y: 0.8 },
      ],
    });
    expect(descriptor.host).toEqual({ scorePolicy: { kind: 'none' } });
    expect(assetManifest).toEqual({ format: 'cynario-assets/1', assets: [] });
    expect(first.members).toEqual([
      'content/asset-manifest.json',
      'content/package.json',
      'content/scenario.json',
      'fonts/inter-latin-ext.woff2',
      'fonts/inter-latin.woff2',
      'fonts/jetbrains-mono-latin-ext.woff2',
      'fonts/jetbrains-mono-latin.woff2',
      'imsmanifest.xml',
      'index.html',
      'LICENSE.txt',
      'runtime/entry-ab12.js',
      'runtime/styles-cd34.css',
      'THIRD-PARTY-NOTICES.txt',
    ]);
    for (const path of ['LICENSE.txt', 'THIRD-PARTY-NOTICES.txt']) {
      const missing = { ...files };
      delete missing[path];
      expect(
        validateScorm12PackageZip(fflate.zipSync(missing), packageFingerprint).errors
      ).toContain(`SCORM package is missing ${path}.`);
    }
    await expect(
      buildScorm12PackageArchive({ ...input, notices: '<!doctype html>' })
    ).rejects.toThrow('invalid THIRD-PARTY-NOTICES.txt');
  });
});
