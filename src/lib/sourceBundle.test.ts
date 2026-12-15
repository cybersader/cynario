/**
 * Producer/consumer round-trip contract for source bundles: a file built by
 * buildSourceBundle() must pass the SHIPPED recipient gate (parseSourceFile),
 * survive addSourceFromFile(), and resolve back to a playable Scenario. If this
 * ever drifts, the export → import → browse → play loop is broken.
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
  buildSourceBundle,
  serializeBundle,
  bundleFilename,
  byteSize,
  formatBytes,
} from './sourceBundle';
import {
  parseSourceFile,
  addSourceFromFile,
  getSourceEntries,
  resolveContent,
  canRun,
} from './marketplace';
import { createSampleScenario, createLogicSampleScenario } from './sampleScenario';

afterEach(() => {
  localStorage.clear();
});

// Fresh-id copies keep round-trip assertions easy to read; source-qualified
// identity now permits equal scenario ids from distinct publishers.
function uniq(s: ReturnType<typeof createSampleScenario>, id: string) {
  return { ...s, id, meta: { ...s.meta, title: `${s.meta.title} (${id})` } };
}

describe('buildSourceBundle → parseSourceFile (the gate accepts our file)', () => {
  it('produces a file the recipient gate parses, with both entries intact', async () => {
    const a = uniq(createSampleScenario(), 'bundle-a');
    const b = uniq(createLogicSampleScenario(), 'bundle-b');

    const bundle = await buildSourceBundle([a, b], {
      name: 'My Pack',
      description: 'Two scenarios',
      author: 'Tester',
    });
    const text = serializeBundle(bundle);

    const parsed = parseSourceFile(text, 'fallback');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.meta.name).toBe('My Pack');
    expect(parsed.meta.trust).toBe('community'); // never `official`
    expect(parsed.entries).toHaveLength(2);
    expect(parsed.entries.map((e) => e.id).sort()).toEqual(['bundle-a', 'bundle-b']);
    // Inline content and publisher-derived Scene Mode metadata survive the gate.
    expect(parsed.entries.every((e) => e.content)).toBe(true);
    expect(parsed.entries.every((e) => e.sceneModes?.totalScenes === e.content?.nodes.length)).toBe(
      true
    );
  });

  it('preserves canonical polygon geometry in inline ZIP-adjacent source content', async () => {
    const a = uniq(createSampleScenario(), 'bundle-polygon');
    a.version = '3.0';
    const output = a.nodes[0].data.outputs?.[0];
    if (!output) throw new Error('sample output missing');
    output.presentations = {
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
    };
    const bundle = await buildSourceBundle([a], { name: 'Polygons' }, { sign: false });
    expect(bundle.entries[0].content?.version).toBe('3.0');
    expect(bundle.entries[0].content?.nodes[0].data.outputs?.[0].presentations?.image).toEqual(
      output.presentations.image
    );
  });

  it('refuses future-major scenarios before inline source serialization', async () => {
    const future = uniq(createSampleScenario(), 'bundle-future');
    future.version = '4.0';
    await expect(buildSourceBundle([future], { name: 'Future' }, { sign: false })).rejects.toThrow(
      /newer than supported|version/i
    );
  });

  it('signs each entry with a byte-correct hash by default', async () => {
    const a = uniq(createSampleScenario(), 'bundle-a');
    const bundle = await buildSourceBundle([a], { name: 'Signed' });
    const entry = bundle.entries[0];
    expect(entry.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(entry.sig).toMatch(/^[0-9a-f]+$/);
    expect(entry.publicKey).toMatch(/^[0-9a-f]{64}$/);
  });

  it('fails closed instead of silently exporting unsigned with malformed persisted identity', async () => {
    const a = uniq(createSampleScenario(), 'bundle-a');
    const raw = '{"privateKeyHex":"nothex","publicKeyHex":"x"}';
    localStorage.setItem('cynario_identity', raw);
    await expect(buildSourceBundle([a], { name: 'Refuse downgrade' })).rejects.toThrow(
      /refusing to replace/
    );
    expect(localStorage.getItem('cynario_identity')).toBe(raw);
  });

  it('can build an unsigned bundle when signing is turned off', async () => {
    const a = uniq(createSampleScenario(), 'bundle-a');
    const bundle = await buildSourceBundle([a], { name: 'Plain' }, { sign: false });
    expect(bundle.entries[0].hash).toBeUndefined();
    expect(bundle.entries[0].sig).toBeUndefined();
  });
});

describe('full round trip: build → import → resolve → play', () => {
  it('imported entries resolve to a runnable scenario', async () => {
    const a = uniq(createSampleScenario(), 'rt-a');
    const b = uniq(createLogicSampleScenario(), 'rt-b');

    const text = serializeBundle(await buildSourceBundle([a, b], { name: 'RT' }));
    const parsed = parseSourceFile(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const source = addSourceFromFile(parsed);
    expect(source).not.toBeNull();
    if (!source) return;

    const entries = await getSourceEntries(source);
    expect(entries).toHaveLength(2);
    expect(entries.every((e) => e.source === source.id)).toBe(true);

    for (const entry of entries) {
      expect(canRun(entry)).toBe(true);
      const content = await resolveContent(entry, source);
      expect(content).not.toBeNull();
      expect(content?.nodes.length).toBeGreaterThan(0);
    }
  });
});

describe('file naming + size helpers', () => {
  it('slugs the bundle name into a safe filename', () => {
    expect(bundleFilename('My Great Pack!')).toBe('my-great-pack.cynario-bundle.json');
    expect(bundleFilename('   ')).toBe('bundle.cynario-bundle.json');
  });

  it('reports byte size and a human label', () => {
    expect(byteSize('abc')).toBe(3);
    expect(formatBytes(3)).toBe('3 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(1.8 * 1024 * 1024)).toBe('1.8 MB');
  });
});
