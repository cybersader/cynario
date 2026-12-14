import { describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@/types/scenario';
import { scenarioContentFingerprint } from '@/lib/learning/contentFingerprint';
import { loadScorm12ScenarioPackage } from './packageContent';

const scenario: Scenario = {
  id: 'package-scenario',
  version: '2.1',
  startNodeId: 'start',
  meta: {
    title: 'Package scenario',
    created: '2026-01-01T00:00:00.000Z',
    modified: '2026-01-01T00:00:00.000Z',
  },
  nodes: [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Start',
        content: 'Ready',
        outputs: [
          {
            id: 'legacy-image-region',
            type: 'button',
            label: 'Cabinet',
            presentations: {
              image: {
                v: 1,
                geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
              },
            },
          },
        ],
      } as never,
    },
  ],
  edges: [],
};

const fingerprint = await scenarioContentFingerprint(scenario);

const descriptor = {
  format: 'cynario-learning-package/1',
  hostProfile: 'scorm-1.2',
  adapterVersion: 1,
  resumeCodecVersion: 1,
  runtime: { kind: 'cynario-player', version: '0.9.0-alpha.1' },
  content: {
    kind: 'scenario',
    id: scenario.id,
    version: scenario.version,
    title: scenario.meta.title,
    fingerprint,
    entry: 'content/scenario.json',
  },
  assetsManifest: 'content/asset-manifest.json',
  host: { scorePolicy: { kind: 'none' } },
} as const;

function fetcher(overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    'content/package.json': descriptor,
    'content/scenario.json': scenario,
    'content/asset-manifest.json': { format: 'cynario-assets/1', assets: [] },
    ...overrides,
  };
  return vi.fn(async (input: RequestInfo | URL) => {
    const key = String(input);
    return key in values
      ? new Response(JSON.stringify(values[key]), { status: 200 })
      : new Response('', { status: 404 });
  });
}

describe('SCORM package content loading', () => {
  it('verifies a legacy bare Scenario against its descriptor, then migrates it to current', async () => {
    const fetch = fetcher();
    const loaded = await loadScorm12ScenarioPackage(fetch as typeof globalThis.fetch);

    expect(loaded.scenario).toMatchObject({ id: scenario.id, version: '3.0' });
    expect(loaded.scenario.nodes[0].data.outputs?.[0].presentations?.image).toEqual({
      v: 2,
      geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
    });
    expect(fetch.mock.calls.map(([path]) => String(path))).toEqual([
      'content/package.json',
      'content/scenario.json',
      'content/asset-manifest.json',
    ]);
  });

  it('fails visibly for an unknown content kind before loading content', async () => {
    const fetch = fetcher({
      'content/package.json': {
        ...descriptor,
        content: { ...descriptor.content, kind: 'knowledge-app' },
      },
    });
    await expect(loadScorm12ScenarioPackage(fetch as typeof globalThis.fetch)).rejects.toThrow(
      'Unsupported learning content kind: knowledge-app'
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects an asset manifest that omits the Scenario dependency set', async () => {
    const hash = 'a'.repeat(64);
    const mediaScenario: Scenario = {
      ...scenario,
      nodes: [
        {
          ...scenario.nodes[0],
          data: {
            ...scenario.nodes[0].data,
            sceneMode: 'video',
            video: { src: `asset:sha256-${hash}` },
          },
        },
      ],
    };
    const mediaDescriptor = {
      ...descriptor,
      content: {
        ...descriptor.content,
        fingerprint: await scenarioContentFingerprint(mediaScenario),
      },
    };
    await expect(
      loadScorm12ScenarioPackage(
        fetcher({
          'content/package.json': mediaDescriptor,
          'content/scenario.json': mediaScenario,
          'content/asset-manifest.json': { format: 'cynario-assets/1', assets: [] },
        }) as typeof globalThis.fetch
      )
    ).rejects.toThrow('Invalid asset manifest');
  });

  it('rejects descriptor/Scenario identity drift and malformed asset manifests', async () => {
    await expect(
      loadScorm12ScenarioPackage(
        fetcher({
          'content/scenario.json': { ...scenario, id: 'another-scenario' },
        }) as typeof globalThis.fetch
      )
    ).rejects.toThrow('identity does not match');

    await expect(
      loadScorm12ScenarioPackage(
        fetcher({
          'content/scenario.json': {
            ...scenario,
            nodes: [
              {
                ...scenario.nodes[0],
                data: { ...scenario.nodes[0].data, content: 'Tampered package content' },
              },
            ],
          },
        }) as typeof globalThis.fetch
      )
    ).rejects.toThrow('fingerprint does not match');

    await expect(
      loadScorm12ScenarioPackage(
        fetcher({
          'content/asset-manifest.json': {
            format: 'cynario-assets/1',
            assets: [
              {
                hash: 'bad',
                sha256: 'bad',
                path: 'content/assets/bad',
                type: 'image/png',
                size: 1,
                uses: [],
              },
            ],
          },
        }) as typeof globalThis.fetch
      )
    ).rejects.toThrow('Invalid asset manifest');
  });
});
