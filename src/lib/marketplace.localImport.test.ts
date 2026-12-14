import { afterEach, describe, expect, it, vi } from 'vitest';
import { addSourceFromFile, getAddedSources, parseSourceFile } from './marketplace';
import { createSampleScenario } from './sampleScenario';
import { buildSourceBundle, serializeBundle } from './sourceBundle';
import { publishSource } from './federationPublish';
import { exportScenario } from './storage';

const key = 'cynario_marketplace_sources';
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});
describe('local file-import timestamp', () => {
  it('stores the time of this import, never a publisher-supplied date', () => {
    const start = Date.now();
    const imported = parseSourceFile(
      JSON.stringify({
        source: { name: 'Local drills', localImportedAt: '2000-11-21T10:15:00.000Z' },
        entries: [{ id: 'a', title: 'A' }],
      })
    );
    if (!imported.ok) throw Error(imported.reason);
    const added = addSourceFromFile(imported)!;
    expect(Date.parse(added.localImportedAt!)).toBeGreaterThanOrEqual(start);
    expect(Date.parse(added.localImportedAt!)).toBeLessThanOrEqual(Date.now());
    expect(getAddedSources()[0].localImportedAt).toBe(added.localImportedAt);
  });
  it('keeps old and malformed-date records without manufacturing an import date', () => {
    const raw = JSON.stringify(
      [undefined, null, 12, 'not a date', '2026-02-30T00:00:00.000Z'].map((localImportedAt, i) => ({
        id: `legacy-${i}`,
        name: 'Imported',
        trust: 'community',
        bundledEntries: [],
        localImportedAt,
      }))
    );
    localStorage.setItem(key, raw);
    const records = getAddedSources();
    expect(records).toHaveLength(5);
    for (const rec of records) expect(rec).not.toHaveProperty('localImportedAt');
    expect(localStorage.getItem(key)).toBe(raw);
  });
  it.each(['2099-01-01T00:00:00.000Z', '2026-11-21T12:04:00.000Z', '2026-11-21T12:00:00.001Z'])(
    'ignores future date %s without dropping the file or modifying storage',
    (localImportedAt) => {
      vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-21T12:00:00.000Z'));
      const raw = JSON.stringify([
        {
          id: 'future',
          name: 'Future',
          trust: 'community',
          bundledEntries: [],
          localImportedAt,
        },
      ]);
      localStorage.setItem(key, raw);
      const records = getAddedSources();
      expect(records.map((r) => r.id)).toEqual(['future']);
      expect(records[0]).not.toHaveProperty('localImportedAt');
      expect(localStorage.getItem(key)).toBe(raw);
    }
  );
  it('does not serialize local source metadata into scenario exports, bundles or published artifacts', async () => {
    const scenario = createSampleScenario();
    const source = {
      id: 'old',
      name: 'Local drills',
      trust: 'community' as const,
      bundledEntries: [],
      localImportedAt: '2001-03-06T15:00:00.000Z',
    };
    localStorage.setItem(key, JSON.stringify([source]));
    const local = getAddedSources()[0];
    const bundle = await buildSourceBundle([scenario], local, { sign: false });
    const publication = await publishSource([scenario], local, 'https://publisher.example');
    expect(publication.index.entries).toHaveLength(1);
    for (const text of [
      exportScenario(scenario),
      serializeBundle(bundle),
      ...publication.files.map((f) => String(f.content)),
    ]) {
      expect(text).not.toContain('localImportedAt');
      expect(text).not.toContain(source.localImportedAt);
    }
  });
});
