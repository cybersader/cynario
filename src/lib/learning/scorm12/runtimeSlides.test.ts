import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { scenarioContentFingerprint } from '@/lib/learning/contentFingerprint';
import { SLIDES_RUNTIME_ASSETS } from '@/lib/slides/revealAssets.generated';
import { prepareScenarioForEmission } from '@/lib/storage';
import { SCHEMA_VERSION } from '@/types/schemaVersion';
import type { Scenario } from '@/types/scenario';
import { loadLocalScorm12BuildResources } from '../../../../scripts/scorm12-local-resources';
import { buildScorm12PackageArchive } from './package';

const root = resolve(process.cwd(), 'public');
const runtimeRoot = resolve(root, 'scorm12-runtime');
const manifest = JSON.parse(readFileSync(resolve(runtimeRoot, 'resources.json'), 'utf8')) as {
  runtime: string[];
};

const scenario: Scenario = {
  id: 'scorm-external-slides',
  version: SCHEMA_VERSION,
  startNodeId: 'start',
  meta: {
    title: 'External Slides runtime fixture',
    created: '2026-10-01T00:00:00.000Z',
    modified: '2026-10-01T00:00:00.000Z',
  },
  nodes: [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 0 },
      data: { title: 'Slides', content: '# Offline slide', sceneMode: 'slides', outputs: [] },
    },
  ],
  edges: [],
};

describe('compiled SCORM external Slides runtime', () => {
  it('carries every current generated JS/CSS member with identical bytes', () => {
    const entry = manifest.runtime.find((member) => member.startsWith('runtime/entry-'))!;
    const bundle = readFileSync(resolve(runtimeRoot, entry), 'utf8');
    expect(bundle).toContain('./runtime/');
    expect(bundle).not.toContain('/runtime/slides-');
    for (const filename of Object.values(SLIDES_RUNTIME_ASSETS)) {
      expect(manifest.runtime).toContain(`runtime/${filename}`);
      expect(bundle).toContain(filename);
      expect(readFileSync(resolve(runtimeRoot, 'runtime', filename))).toEqual(
        readFileSync(resolve(root, 'runtime', filename))
      );
    }
  });

  it('loads and exports the complete external engine, controllers, fonts and theme CSS offline', async () => {
    const resources = await loadLocalScorm12BuildResources();
    const input = {
      ...resources,
      scenario,
      fingerprint: await scenarioContentFingerprint(prepareScenarioForEmission(scenario)),
      scorePolicy: { kind: 'none' as const },
    };
    const archive = await buildScorm12PackageArchive(input);
    expect((await buildScorm12PackageArchive(input)).sha256).toBe(archive.sha256);
    const members = unzipSync(archive.bytes);
    const imsManifest = new TextDecoder().decode(members['imsmanifest.xml']);
    const notices = new TextDecoder().decode(members['THIRD-PARTY-NOTICES.txt']);
    expect(notices).toBe(readFileSync('THIRD-PARTY-NOTICES.md', 'utf8'));
    expect(new TextDecoder().decode(members['LICENSE.txt'])).toBe(readFileSync('LICENSE', 'utf8'));
    expect(imsManifest).toContain('<file href="LICENSE.txt" />');
    expect(imsManifest).toContain('<file href="THIRD-PARTY-NOTICES.txt" />');
    for (const { path } of resources.fonts) expect(notices).toContain(`public/${path}`);
    for (const family of ['Inter', 'JetBrains-Mono', 'League-Gothic']) {
      expect(notices).toContain(
        readFileSync(resolve(root, `fonts/OFL-${family}.txt`), 'utf8').trim()
      );
    }
    for (const filename of Object.values(SLIDES_RUNTIME_ASSETS)) {
      const path = `runtime/${filename}`;
      expect(members[path]).toEqual(new Uint8Array(readFileSync(resolve(root, path))));
      expect(imsManifest).toContain(`<file href="${path}"`);
    }
  });
});
